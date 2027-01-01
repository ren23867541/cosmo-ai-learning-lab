import net from 'node:net';
// pg is not a cosmo-3 dependency; point PG_MODULE at an installed copy if needed.
const pg = (await import(process.env.PG_MODULE || 'pg')).default;

export function connectViaProxy(targetHost, targetPort) {
  return new Promise((resolve, reject) => {
    const proxyUrl = new URL(process.env.https_proxy || process.env.HTTPS_PROXY);
    const sock = net.createConnection(Number(proxyUrl.port), proxyUrl.hostname);
    const timer = setTimeout(() => { sock.destroy(); reject(new Error('proxy CONNECT timeout')); }, 30000);
    sock.once('error', (e) => { clearTimeout(timer); reject(e); });
    sock.once('connect', () => {
      let req = `CONNECT ${targetHost}:${targetPort} HTTP/1.1\r\nHost: ${targetHost}:${targetPort}\r\n`;
      if (proxyUrl.username) {
        const cred = Buffer.from(`${decodeURIComponent(proxyUrl.username)}:${decodeURIComponent(proxyUrl.password || '')}`).toString('base64');
        req += `Proxy-Authorization: Basic ${cred}\r\n`;
      }
      req += 'Proxy-Connection: keep-alive\r\n\r\n';
      sock.write(req);
      let buf = Buffer.alloc(0);
      const onData = (chunk) => {
        buf = Buffer.concat([buf, chunk]);
        const idx = buf.indexOf('\r\n\r\n');
        if (idx === -1) return;
        sock.removeListener('data', onData);
        const head = buf.subarray(0, idx).toString();
        const rest = buf.subarray(idx + 4);
        clearTimeout(timer);
        if (!/^HTTP\/1\.[01] 200/.test(head)) {
          sock.destroy();
          reject(new Error('proxy CONNECT rejected: ' + head.split('\r\n')[0]));
          return;
        }
        if (rest.length) sock.unshift(rest);
        // pg calls stream.connect(port, host); socket is already connected via tunnel.
        sock.connect = () => { process.nextTick(() => sock.emit('connect')); return sock; };
        resolve(sock);
      };
      sock.on('data', onData);
    });
  });
}

export async function pgViaProxy({ host, port, user }) {
  const sock = await connectViaProxy(host, port);
  const client = new pg.Client({
    host, port, user, database: 'postgres',
    password: process.env.PGPASSWORD,
    ssl: { rejectUnauthorized: false },
    stream: () => sock,
    connectionTimeoutMillis: 30000,
    statement_timeout: 60000,
  });
  await client.connect();
  return client;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const ref = 'yhlonodsijmtbtkqiwnx';
  const targets = [
    { name: 'direct-5432-via-proxy', host: `db.${ref}.supabase.co`, port: 5432, user: 'postgres' },
    { name: 'pooler-session-5432-via-proxy', host: 'aws-0-ap-southeast-1.pooler.supabase.com', port: 5432, user: `postgres.${ref}` },
  ];
  for (const t of targets) {
    const start = Date.now();
    try {
      const c = await pgViaProxy(t);
      const r = await c.query('select current_user as cu, current_database() as db, version() as v');
      console.log(t.name, 'OK', Date.now() - start, 'ms', r.rows[0].cu, r.rows[0].db, String(r.rows[0].v).slice(0, 45));
      await c.end();
    } catch (e) {
      console.log(t.name, 'FAIL', Date.now() - start, 'ms', e.code || '', String(e.message).slice(0, 220));
    }
  }
}
