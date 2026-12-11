// Reschedule agent: gives slots freed by a sick vet to people on the waitlist, using Claude to match them.
import { createClient } from 'npm:@supabase/supabase-js@2'
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info' }
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, 'Content-Type': 'application/json' } })

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  const body = await req.json().catch(() => ({}))
  if (body.reset === true) {
    // Demo reset: empty the waitlist, then add the three demo pets one second apart so their order is fixed.
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
    const { error: de } = await admin.from('waitlist').delete().gte('id', 0)
    if (de) return json({ error: de.message }, 500)
    const t = Date.now() - 3000
    const { error: ie } = await admin.from('waitlist').insert([
      { owner: 'Dana', pet: 'Biscuit', wants: 'Morning', created_at: new Date(t).toISOString() },
      { owner: 'Sam', pet: 'Miso', wants: 'Afternoon', created_at: new Date(t + 1000).toISOString() },
      { owner: 'Lee', pet: 'Pip', wants: 'Any time', created_at: new Date(t + 2000).toISOString() }])
    return ie ? json({ error: ie.message }, 500) : json({ reset: true })
  }
  const slots = body.slots ?? []
  const freed = (Array.isArray(slots) ? slots : []).map(String).map(s => s.trim()).filter(s => /^\d{1,2}:\d{2}$/.test(s)).slice(0, 10)
  if (!freed.length) return json({ error: 'Give freed slots as times like 09:30' }, 400)
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
  const { data: waiting, error } = await db.from('waitlist').select('id,owner,pet,wants,created_at').is('slot', null).order('created_at').limit(30)
  if (error) return json({ error: error.message }, 500)
  if (!waiting.length) return json({ assigned: [], note: 'Nobody is waiting.' })
  const prompt = `You are the rescheduling agent of a vet clinic. A vet called in sick, which freed these slots today: ${freed.join(', ')}.
Waitlist, oldest first (JSON): ${JSON.stringify(waiting)}
Give each slot to at most one waiting pet. Respect each owner's preference (Morning = before 12:00, Afternoon = 12:00 or later, Any time = either). Among those who fit, the one waiting longest goes first. Leave a slot empty if nobody fits.
Reply with JSON only: {"assignments":[{"id":<waitlist id>,"slot":"HH:MM","reason":"<one short sentence>"}]}`
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': Deno.env.get('ANTHROPIC_API_KEY')!, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({ model: 'claude-haiku-5-5', max_tokens: 2000, messages: [{ role: 'user', content: prompt }] }),
  })
  if (!r.ok) return json({ error: `Claude: ${r.status} ${await r.text()}` }, 502)
  const reply = await r.json()
  const text = (reply.content ?? []).filter((c: { type: string }) => c.type === 'text').map((c: { text: string }) => c.text).join('')
  let plan: { assignments?: { id: number; slot: string; reason: string }[] }
  try { plan = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)) } catch { return json({ error: 'Agent reply was not JSON', text, stop: reply.stop_reason, parts: (reply.content ?? []).map((c: { type: string }) => c.type) }, 502) }
  const ids = new Set(waiting.map(w => w.id)), used = new Set<string>(), done = []
  for (const a of plan.assignments ?? []) {
    if (!ids.has(a.id) || !freed.includes(a.slot) || used.has(a.slot)) continue
    used.add(a.slot); ids.delete(a.id)
    const { error: e } = await db.from('waitlist').update({ slot: a.slot, reason: String(a.reason).slice(0, 200) }).eq('id', a.id).is('slot', null)
    if (!e) done.push(a)
  }
  return json({ assigned: done })
})
