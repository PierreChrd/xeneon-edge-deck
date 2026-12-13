param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('Get', 'Set', 'ToggleMute', 'List', 'GetDevice', 'SetDevice', 'SetDefault')]
  [string]$Action,
  [int]$Volume = 0,
  [string]$DeviceId = ''
)

$ErrorActionPreference = 'Stop'

$source = @'
using System;
using System.Runtime.InteropServices;

namespace EdgeDeckAudio {
  [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDeviceEnumerator {
    int EnumAudioEndpoints(int dataFlow, int stateMask, out IMMDeviceCollection devices);
    int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice device);
    int GetDevice([MarshalAs(UnmanagedType.LPWStr)] string id, out IMMDevice device);
    int RegisterEndpointNotificationCallback(IntPtr callback);
    int UnregisterEndpointNotificationCallback(IntPtr callback);
  }

  [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDevice {
    int Activate(ref Guid iid, uint context, IntPtr activationParameters, [MarshalAs(UnmanagedType.IUnknown)] out object instance);
    int OpenPropertyStore(int access, out IPropertyStore properties);
    int GetId([MarshalAs(UnmanagedType.LPWStr)] out string id);
    int GetState(out int state);
  }

  [ComImport, Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDeviceCollection { int GetCount(out int count); int Item(int index, out IMMDevice device); }

  [ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IPropertyStore {
    int GetCount(out int count);
    int GetAt(int index, out PROPERTYKEY key);
    int GetValue(ref PROPERTYKEY key, out PROPVARIANT value);
    int SetValue(ref PROPERTYKEY key, ref PROPVARIANT value);
    int Commit();
  }

  [ComImport, Guid("870AF99C-171D-4F9E-AF0D-E63DF40C2BC9")]
  class PolicyConfigClient { }

  [ComImport, Guid("F8679F50-850A-41CF-9C72-430F290290C8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IPolicyConfig {
    [PreserveSig] int GetMixFormat([MarshalAs(UnmanagedType.LPWStr)] string deviceId, IntPtr format);
    [PreserveSig] int GetDeviceFormat([MarshalAs(UnmanagedType.LPWStr)] string deviceId, [MarshalAs(UnmanagedType.Bool)] bool isDefault, IntPtr format);
    [PreserveSig] int ResetDeviceFormat([MarshalAs(UnmanagedType.LPWStr)] string deviceId);
    [PreserveSig] int SetDeviceFormat([MarshalAs(UnmanagedType.LPWStr)] string deviceId, IntPtr endpointFormat, IntPtr mixFormat);
    [PreserveSig] int GetProcessingPeriod([MarshalAs(UnmanagedType.LPWStr)] string deviceId, [MarshalAs(UnmanagedType.Bool)] bool isDefault, IntPtr defaultPeriod, IntPtr minimumPeriod);
    [PreserveSig] int SetProcessingPeriod([MarshalAs(UnmanagedType.LPWStr)] string deviceId, IntPtr period);
    [PreserveSig] int GetShareMode([MarshalAs(UnmanagedType.LPWStr)] string deviceId, IntPtr mode);
    [PreserveSig] int SetShareMode([MarshalAs(UnmanagedType.LPWStr)] string deviceId, IntPtr mode);
    [PreserveSig] int GetPropertyValue([MarshalAs(UnmanagedType.LPWStr)] string deviceId, [MarshalAs(UnmanagedType.Bool)] bool store, IntPtr key, IntPtr value);
    [PreserveSig] int SetPropertyValue([MarshalAs(UnmanagedType.LPWStr)] string deviceId, [MarshalAs(UnmanagedType.Bool)] bool store, IntPtr key, IntPtr value);
    [PreserveSig] int SetDefaultEndpoint([MarshalAs(UnmanagedType.LPWStr)] string deviceId, int role);
    [PreserveSig] int SetEndpointVisibility([MarshalAs(UnmanagedType.LPWStr)] string deviceId, [MarshalAs(UnmanagedType.Bool)] bool visible);
  }
  [StructLayout(LayoutKind.Sequential)] struct PROPERTYKEY { public Guid fmtid; public int pid; }
  [StructLayout(LayoutKind.Explicit, Size=16)] struct PROPVARIANT { [FieldOffset(0)] public ushort vt; [FieldOffset(8)] public IntPtr pointerValue; }

  [ComImport, Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioEndpointVolume {
    int RegisterControlChangeNotify(IntPtr notify);
    int UnregisterControlChangeNotify(IntPtr notify);
    int GetChannelCount(out uint channelCount);
    int SetMasterVolumeLevel(float levelDb, ref Guid context);
    int SetMasterVolumeLevelScalar(float level, ref Guid context);
    int GetMasterVolumeLevel(out float levelDb);
    int GetMasterVolumeLevelScalar(out float level);
    int SetChannelVolumeLevel(uint channel, float levelDb, ref Guid context);
    int SetChannelVolumeLevelScalar(uint channel, float level, ref Guid context);
    int GetChannelVolumeLevel(uint channel, out float levelDb);
    int GetChannelVolumeLevelScalar(uint channel, out float level);
    int SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, ref Guid context);
    int GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute);
    int GetVolumeStepInfo(out uint step, out uint stepCount);
    int VolumeStepUp(ref Guid context);
    int VolumeStepDown(ref Guid context);
    int QueryHardwareSupport(out uint hardwareSupportMask);
    int GetVolumeRange(out float minDb, out float maxDb, out float incrementDb);
  }

  public static class MasterVolume {
    static IAudioEndpointVolume GetEndpoint(string deviceId = null) {
      var type = Type.GetTypeFromCLSID(new Guid("BCDE0395-E52F-467C-8E3D-C4579291692E"));
      var enumerator = (IMMDeviceEnumerator)Activator.CreateInstance(type);
      IMMDevice device;
      if (String.IsNullOrEmpty(deviceId)) Marshal.ThrowExceptionForHR(enumerator.GetDefaultAudioEndpoint(0, 1, out device));
      else Marshal.ThrowExceptionForHR(enumerator.GetDevice(deviceId, out device));
      object instance;
      var iid = new Guid("5CDF2C82-841E-4546-9722-0CF74078229A");
      Marshal.ThrowExceptionForHR(device.Activate(ref iid, 23, IntPtr.Zero, out instance));
      return (IAudioEndpointVolume)instance;
    }

    static string ReadEndpoint(IMMDevice device) {
      var endpoint = Activate(device);
      float volume; bool muted;
      Marshal.ThrowExceptionForHR(endpoint.GetMasterVolumeLevelScalar(out volume));
      Marshal.ThrowExceptionForHR(endpoint.GetMute(out muted));
      string id; device.GetId(out id);
      return "{\"id\":" + Json(id) + ",\"name\":" + Json(Name(device)) + ",\"volume\":" + (int)Math.Round(volume * 100) + ",\"muted\":" + (muted ? "true" : "false") + "}";
    }

    static IAudioEndpointVolume Activate(IMMDevice device) {
      object instance; var iid = new Guid("5CDF2C82-841E-4546-9722-0CF74078229A");
      Marshal.ThrowExceptionForHR(device.Activate(ref iid, 23, IntPtr.Zero, out instance));
      return (IAudioEndpointVolume)instance;
    }
    static string Json(string value) { return "\"" + (value ?? "").Replace("\\", "\\\\").Replace("\"", "\\\"").Replace("\r", "").Replace("\n", " ") + "\""; }
    static string Name(IMMDevice device) {
      try {
        IPropertyStore store; Marshal.ThrowExceptionForHR(device.OpenPropertyStore(0, out store));
        var key = new PROPERTYKEY { fmtid = new Guid("A45C254E-DF1C-4EFD-8020-67D146A850E0"), pid = 14 };
        PROPVARIANT value; Marshal.ThrowExceptionForHR(store.GetValue(ref key, out value));
        if (value.vt == 31 && value.pointerValue != IntPtr.Zero) return Marshal.PtrToStringUni(value.pointerValue);
      } catch { }
      string id; device.GetId(out id); return id;
    }
    public static string List() {
      var type = Type.GetTypeFromCLSID(new Guid("BCDE0395-E52F-467C-8E3D-C4579291692E"));
      var enumerator = (IMMDeviceEnumerator)Activator.CreateInstance(type); IMMDeviceCollection devices;
      Marshal.ThrowExceptionForHR(enumerator.EnumAudioEndpoints(0, 1, out devices)); int count; Marshal.ThrowExceptionForHR(devices.GetCount(out count));
      var rows = new System.Collections.Generic.List<string>();
      for (int i = 0; i < count; i++) { IMMDevice device; if (devices.Item(i, out device) == 0) rows.Add(ReadEndpoint(device)); }
      return "[" + String.Join(",", rows.ToArray()) + "]";
    }
    public static string Read(string deviceId = null) {
      if (String.IsNullOrEmpty(deviceId)) return ReadEndpoint(GetDefaultDevice());
      var type = Type.GetTypeFromCLSID(new Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")); var enumerator = (IMMDeviceEnumerator)Activator.CreateInstance(type); IMMDevice device;
      Marshal.ThrowExceptionForHR(enumerator.GetDevice(deviceId, out device)); return ReadEndpoint(device);
    }
    static IMMDevice GetDefaultDevice() {
      var type = Type.GetTypeFromCLSID(new Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")); var enumerator = (IMMDeviceEnumerator)Activator.CreateInstance(type); IMMDevice device;
      Marshal.ThrowExceptionForHR(enumerator.GetDefaultAudioEndpoint(0, 1, out device)); return device;
    }

    public static string Set(int volume) {
      var endpoint = GetEndpoint();
      var context = Guid.Empty;
      Marshal.ThrowExceptionForHR(endpoint.SetMasterVolumeLevelScalar(Math.Max(0, Math.Min(100, volume)) / 100f, ref context));
      return Read();
    }
    public static string SetDevice(string deviceId, int volume) {
      var endpoint = GetEndpoint(deviceId); var context = Guid.Empty;
      Marshal.ThrowExceptionForHR(endpoint.SetMasterVolumeLevelScalar(Math.Max(0, Math.Min(100, volume)) / 100f, ref context));
      return Read(deviceId);
    }
    public static string SetDefault(string deviceId) {
      if (String.IsNullOrWhiteSpace(deviceId)) throw new ArgumentException("Choisis une sortie audio détectée.");
      IMMDevice device; var type = Type.GetTypeFromCLSID(new Guid("BCDE0395-E52F-467C-8E3D-C4579291692E"));
      var enumerator = (IMMDeviceEnumerator)Activator.CreateInstance(type);
      Marshal.ThrowExceptionForHR(enumerator.GetDevice(deviceId, out device));
      var policy = (IPolicyConfig)new PolicyConfigClient();
      for (int role = 0; role < 3; role++) Marshal.ThrowExceptionForHR(policy.SetDefaultEndpoint(deviceId, role));
      return Read(deviceId);
    }

    public static string ToggleMute() {
      var endpoint = GetEndpoint();
      bool muted;
      Marshal.ThrowExceptionForHR(endpoint.GetMute(out muted));
      var context = Guid.Empty;
      Marshal.ThrowExceptionForHR(endpoint.SetMute(!muted, ref context));
      return Read();
    }
  }
}
'@

if (-not ('EdgeDeckAudio.MasterVolume' -as [type])) {
  Add-Type -TypeDefinition $source -Language CSharp
}

switch ($Action) {
  'Get' { [EdgeDeckAudio.MasterVolume]::Read() }
  'Set' { [EdgeDeckAudio.MasterVolume]::Set($Volume) }
  'ToggleMute' { [EdgeDeckAudio.MasterVolume]::ToggleMute() }
  'List' { [EdgeDeckAudio.MasterVolume]::List() }
  'GetDevice' { [EdgeDeckAudio.MasterVolume]::Read($DeviceId) }
  'SetDevice' { [EdgeDeckAudio.MasterVolume]::SetDevice($DeviceId, $Volume) }
  'SetDefault' { [EdgeDeckAudio.MasterVolume]::SetDefault($DeviceId) }
}
