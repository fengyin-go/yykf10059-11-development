import { ProxyEngine } from '/workspace/frontend/src/domain/proxy/engine.ts'
const e = new ProxyEngine()
console.log('creds', e.state.credentials.length, 'wos', e.state.writeOffs.length, 'ev', e.state.evidence.length)
console.log('stats', JSON.stringify(e.stats ? null : null))
