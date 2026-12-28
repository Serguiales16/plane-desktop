import { test } from 'node:test'
import assert from 'node:assert/strict'
import { AccessNavigation, accessOrigin, workspacePath, externalLink } from '../src/main/shell-policy.ts'

const plane = 'https://plane.example.org'
const access = accessOrigin + '/cdn-cgi/access/login/plane.example.org'
const dash = 'https://dash.cloudflare.com'
const callback = 'https://oauth-callbacks.cloudflareaccess.com/cdn-cgi/access/outbound-oauth-callback'
const start = dash + '/oauth2/auth?' + new URLSearchParams({ client_id: 'sample', response_type: 'code',
  state: 'sample', code_challenge_method: 'S256', code_challenge: 'sample', redirect_uri: callback })
const login = dash + '/login?login_challenge=demo'

test('Access: clic y redirección de login, retorno y fin del permiso', () => {
  const nav = new AccessNavigation()
  assert(nav.allows(start, plane, true, access + '?request=example'))
  assert(nav.allows(login, plane, true, access))
  nav.committed(login, plane)
  assert(nav.allows(dash + '/oauth2/auth?login_verifier=demo', plane, true, login))
  assert(nav.allows(callback + '?code=demo', plane, true, login))
  assert.equal(workspacePath(callback, plane, 'personal'), undefined)
  assert.equal(externalLink(callback, plane), undefined)
  nav.committed(access, plane)
  assert(!nav.allows(login, plane, true, access))
  assert(nav.allows(plane + '/personal', plane, true, access))
})
test('Access: no se concede desde Plane, otros servidores, iframes ni con retorno externo', () => {
  const nav = new AccessNavigation()
  for (const source of [plane,access + '.invalid',access.replace('https://','https://other.')]) assert(!nav.allows(start,plane,true,source))
  assert(!nav.allows(start, plane, false, access))
  for (const bad of [start + '&redirect_uri=https://example.com',start.replace('S256','plain'),start.replace('dash.cloudflare.com','dash.cloudflare.com.example.org'),start.replace('oauth-callbacks','other')]) assert(!nav.allows(bad,plane,true,access))
  assert(!nav.allows(login,plane,true,access))
})
test('Access: ni panel administrativo, ni dominios parecidos, ni permiso perpetuo', () => {
 const nav=new AccessNavigation()
 assert(nav.allows(start,plane,true,access,1))
 for (const bad of [dash+'/admin',callback+'/x',login.replace('dash.', 'other.'),'https://other.cloudflareaccess.com/']) assert(!nav.allows(bad,plane,true,login,2))
 assert(!nav.allows(login,plane,false,login,2))
 assert(!nav.allows(login,plane,true,login,900001))
})
