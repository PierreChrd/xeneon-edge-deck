param(
  [Parameter(Mandatory = $true)][ValidateSet('List', 'Set', 'Serve')][string]$Action,
  [string]$DisplayName = '',
  [int]$PhysicalIndex = 0,
  [ValidateRange(0, 100)][int]$Brightness = 0
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$source = @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;

public static class EdgeDeckDdc {
    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] public struct MONITORINFOEX {
        public int cbSize; public RECT rcMonitor; public RECT rcWork; public uint dwFlags;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string szDevice;
    }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] public struct PHYSICAL_MONITOR {
        public IntPtr hPhysicalMonitor;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string szPhysicalMonitorDescription;
    }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] public struct DISPLAY_DEVICE {
        public int cb;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string DeviceName;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string DeviceString;
        public uint StateFlags;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string DeviceID;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string DeviceKey;
    }
    public sealed class Result {
        public string id; public string displayName; public int physicalIndex; public string name; public string friendlyName; public string deviceId;
        public int? brightness; public bool supported; public string error;
    }
    [DllImport("user32.dll", EntryPoint="EnumDisplayDevicesW", CharSet=CharSet.Unicode, SetLastError=true)] private static extern bool EnumDisplayDevices(string device, uint index, ref DISPLAY_DEVICE display, uint flags);
    private delegate bool MonitorEnumProc(IntPtr hMonitor, IntPtr hdc, IntPtr rect, IntPtr data);
    [DllImport("user32.dll", EntryPoint="EnumDisplayMonitors", SetLastError=true)] private static extern bool EnumDisplayMonitors(IntPtr hdc, IntPtr clip, MonitorEnumProc callback, IntPtr data);
    [DllImport("user32.dll", EntryPoint="GetMonitorInfoW", CharSet=CharSet.Unicode, SetLastError=true)] private static extern bool GetMonitorInfo(IntPtr monitor, ref MONITORINFOEX info);
    [DllImport("dxva2.dll", SetLastError=true)] private static extern bool GetNumberOfPhysicalMonitorsFromHMONITOR(IntPtr monitor, out uint count);
    [DllImport("dxva2.dll", SetLastError=true)] private static extern bool GetPhysicalMonitorsFromHMONITOR(IntPtr monitor, uint count, [Out] PHYSICAL_MONITOR[] physicalMonitors);
    [DllImport("dxva2.dll", SetLastError=true)] private static extern bool DestroyPhysicalMonitor(IntPtr monitor);
    [DllImport("dxva2.dll", SetLastError=true)] private static extern bool GetVCPFeatureAndVCPFeatureReply(IntPtr monitor, byte code, IntPtr type, out uint current, out uint maximum);
    [DllImport("dxva2.dll", SetLastError=true)] private static extern bool SetVCPFeature(IntPtr monitor, byte code, uint value);

    private static readonly Dictionary<string, uint> BrightnessMaximum =
        new Dictionary<string, uint>(StringComparer.OrdinalIgnoreCase);

    private static Result DescribeMonitor(MONITORINFOEX info, int index, string physicalName) {
        var device = new DISPLAY_DEVICE();
        device.cb = Marshal.SizeOf(typeof(DISPLAY_DEVICE));
        EnumDisplayDevices(info.szDevice, (uint)index, ref device, 0);
        return new Result {
            displayName = info.szDevice,
            physicalIndex = index,
            id = info.szDevice + "|" + index,
            name = (physicalName ?? "").Trim(),
            friendlyName = (device.DeviceString ?? "").Trim(),
            deviceId = device.DeviceID ?? "",
            error = "DDC/CI brightness unavailable"
        };
    }

    public static Result[] List() {
        var results = new List<Result>();
        BrightnessMaximum.Clear();
        MonitorEnumProc callback = delegate(IntPtr hMonitor, IntPtr hdc, IntPtr rect, IntPtr data) {
            var info = new MONITORINFOEX();
            info.cbSize = Marshal.SizeOf(typeof(MONITORINFOEX));
            if (!GetMonitorInfo(hMonitor, ref info)) return true;
            uint count;
            if (!GetNumberOfPhysicalMonitorsFromHMONITOR(hMonitor, out count) || count == 0) {
                results.Add(DescribeMonitor(info, 0, null));
                return true;
            }
            var physical = new PHYSICAL_MONITOR[count];
            if (!GetPhysicalMonitorsFromHMONITOR(hMonitor, count, physical)) {
                results.Add(DescribeMonitor(info, 0, null));
                return true;
            }
            try {
                for (int i = 0; i < physical.Length; i++) {
                    var item = DescribeMonitor(info, i, physical[i].szPhysicalMonitorDescription);
                    uint current, maximum;
                    if (GetVCPFeatureAndVCPFeatureReply(physical[i].hPhysicalMonitor, 0x10, IntPtr.Zero, out current, out maximum) && maximum > 0) {
                        item.brightness = (int)Math.Min(100, Math.Round(current * 100.0 / maximum));
                        item.supported = true;
                        item.error = null;
                        BrightnessMaximum[item.id] = maximum;
                    }
                    results.Add(item);
                }
            } finally {
                foreach (var monitor in physical) DestroyPhysicalMonitor(monitor.hPhysicalMonitor);
            }
            return true;
        };
        if (!EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, callback, IntPtr.Zero)) throw new Exception("Windows could not enumerate the monitors.");
        GC.KeepAlive(callback);
        return results.ToArray();
    }

    public static bool Set(string displayName, int physicalIndex, int brightness) {
        bool matched = false;
        bool changed = false;
        string id = displayName + "|" + physicalIndex;
        MonitorEnumProc callback = delegate(IntPtr hMonitor, IntPtr hdc, IntPtr rect, IntPtr data) {
            if (matched) return true;
            var info = new MONITORINFOEX();
            info.cbSize = Marshal.SizeOf(typeof(MONITORINFOEX));
            if (!GetMonitorInfo(hMonitor, ref info) || !String.Equals(info.szDevice, displayName, StringComparison.OrdinalIgnoreCase)) return true;
            matched = true;

            uint count;
            if (!GetNumberOfPhysicalMonitorsFromHMONITOR(hMonitor, out count) || physicalIndex < 0 || physicalIndex >= count) return true;
            var physical = new PHYSICAL_MONITOR[count];
            if (!GetPhysicalMonitorsFromHMONITOR(hMonitor, count, physical)) return true;
            try {
                IntPtr handle = physical[physicalIndex].hPhysicalMonitor;
                uint maximum;
                if (!BrightnessMaximum.TryGetValue(id, out maximum)) {
                    uint current;
                    if (!GetVCPFeatureAndVCPFeatureReply(handle, 0x10, IntPtr.Zero, out current, out maximum) || maximum == 0) return true;
                }
                uint value = (uint)Math.Round(maximum * brightness / 100.0);
                changed = SetVCPFeature(handle, 0x10, value);
                if (changed) BrightnessMaximum[id] = maximum;
            } finally {
                foreach (var monitor in physical) DestroyPhysicalMonitor(monitor.hPhysicalMonitor);
            }
            return true;
        };
        if (!EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, callback, IntPtr.Zero)) throw new Exception("Windows could not enumerate the monitors.");
        GC.KeepAlive(callback);
        if (!changed) BrightnessMaximum.Remove(id);
        return changed;
    }
}
'@

Add-Type -TypeDefinition $source -Language CSharp

$pnpDevicesKey = $null
$pnpMonitorNames = @{}

function Get-DdcMonitors {
  $monitors = @([EdgeDeckDdc]::List())
  $deviceIds = @($monitors | ForEach-Object { $_.deviceId } | Sort-Object -Unique) -join '|'
  if ($deviceIds -ne $script:pnpDevicesKey) {
    $script:pnpMonitorNames = @{}
    try {
      foreach ($device in (Get-CimInstance Win32_PnPEntity -Filter "PNPClass='Monitor'" -ErrorAction Stop)) {
        $parts = $device.PNPDeviceID -split '\\'
        if ($parts.Length -ge 2 -and $device.Name -and -not $script:pnpMonitorNames.ContainsKey($parts[1])) {
          $script:pnpMonitorNames[$parts[1]] = $device.Name
        }
      }
      $script:pnpDevicesKey = $deviceIds
    } catch { }
  }

  foreach ($monitor in $monitors) {
    $parts = $monitor.deviceId -split '\\'
    if ($parts.Length -ge 2 -and $script:pnpMonitorNames.ContainsKey($parts[1])) {
      $monitor.friendlyName = $script:pnpMonitorNames[$parts[1]]
    }
  }
  return $monitors
}

function Set-DdcMonitor {
  param(
    [Parameter(Mandatory=$true)][string]$Name,
    [int]$Index,
    [ValidateRange(0, 100)][int]$Level
  )
  if (-not [EdgeDeckDdc]::Set($Name, $Index, $Level)) { throw 'DDC/CI brightness could not be changed.' }
  return @{ id = "$Name|$Index"; displayName = $Name; physicalIndex = $Index; brightness = $Level; ok = $true }
}

switch ($Action) {
  'List' { ConvertTo-Json -InputObject @(Get-DdcMonitors) -Depth 4 -Compress }
  'Set' { Set-DdcMonitor -Name $DisplayName -Index $PhysicalIndex -Level $Brightness | ConvertTo-Json -Compress }
  'Serve' {
    while ($null -ne ($line = [Console]::ReadLine())) {
      $request = $null
      try {
        $request = ConvertFrom-Json -InputObject $line
        switch ($request.action) {
          'List' { $result = @(Get-DdcMonitors) }
          'Set' { $result = Set-DdcMonitor -Name $request.displayName -Index $request.physicalIndex -Level $request.brightness }
          default { throw 'Unknown DDC/CI action.' }
        }
        $response = @{ id = $request.id; result = $result }
      } catch {
        $response = @{ id = $request.id; error = $_.Exception.Message }
      }
      [Console]::WriteLine((ConvertTo-Json -InputObject $response -Depth 6 -Compress))
    }
  }
}
