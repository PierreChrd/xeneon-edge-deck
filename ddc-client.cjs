const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');

function createDdcClient(script) {
  let worker;
  let requestId = 0;

  function stop(session, error) {
    if (worker !== session) return;
    worker = null;
    session.lines.close();
    session.child.kill();
    for (const request of session.pending.values()) {
      clearTimeout(request.timeout);
      request.reject(error);
    }
    session.pending.clear();
  }

  function start() {
    const child = spawn('powershell.exe', [
      '-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-File', script, '-Action', 'Serve'
    ], { windowsHide: true });
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
    const session = { child, lines, pending: new Map() };
    const fail = error => stop(session, error);
    child.stderr.resume();
    child.on('error', fail);
    child.stdin.on('error', fail);
    child.once('exit', () => fail(new Error('Le service DDC/CI a été interrompu.')));
    lines.on('line', line => {
      let response;
      try {
        response = JSON.parse(line);
      } catch {
        fail(new Error('Réponse DDC/CI invalide.'));
        return;
      }
      const request = session.pending.get(response.id);
      if (!request) return;
      session.pending.delete(response.id);
      clearTimeout(request.timeout);
      if (response.error) request.reject(new Error(response.error));
      else request.resolve(response.result);
    });
    return session;
  }

  function request(action, fields = {}) {
    const session = worker ??= start();
    const id = ++requestId;
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => stop(session, new Error('Le moniteur ne répond pas.')), 12000);
      session.pending.set(id, { resolve, reject, timeout });
      session.child.stdin.write(JSON.stringify({ id, action, ...fields }) + '\n');
    });
  }

  return {
    request,
    close() {
      if (worker) stop(worker, new Error('Le service DDC/CI a été arrêté.'));
    }
  };
}

module.exports = { createDdcClient };
