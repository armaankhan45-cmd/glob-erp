import { useState, useEffect, useMemo } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import api from '../api/client'
import { PageHeader } from '../components/ui'
import { Receipt, FileText, FileSpreadsheet, Truck, Plus, Search, Trash2, Printer, ArrowLeft, ArrowRight, Building2, CheckCircle2, Circle, Pencil, Check, Loader2, Sparkles, UploadCloud } from 'lucide-react'

// ═══════════════════════════════════════════════════════════════
// VEHICLE PAPERS — hub
// Money Margin Receipt · Form 22-A · Form 17 · Vahan Paper
// ═══════════════════════════════════════════════════════════════

export const PAPER_TYPES = {
  money_receipt: {
    key: 'money_receipt',
    label: 'Margin Money Receipt',
    short: 'Margin Money',
    desc: '“WE ARE ACCOUNTING A SUM OF RS:- …” receipt format on letterhead',
    icon: Receipt,
    accent: 'var(--info)',
  },
  form_22a: {
    key: 'form_22a',
    label: 'Form No. 22-A',
    short: 'Form 22-A',
    desc: 'FORM22 (A) tanker body-builder certificate in your exact layout',
    icon: FileText,
    accent: 'var(--info)',
  },
  form_17: {
    key: 'form_17',
    label: 'Form 17',
    short: 'Form 17',
    desc: 'Scanned Form 17 with Chassis No. & Engine No. printed below the image',
    icon: FileSpreadsheet,
    accent: 'var(--accent)',
  },
  vahan: {
    key: 'vahan',
    label: 'Vahan Paper',
    short: 'Vahan Paper',
    desc: 'Vahan receipt / paper scan with Chassis No. & Engine No. below the image',
    icon: Truck,
    accent: 'var(--pos)',
  },
}

function fmtAmount(n) {
  if (!n && n !== 0) return ''
  return new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n)
}

function fmtDate(d) {
  if (!d) return ''
  const dt = new Date(d)
  if (isNaN(dt.getTime())) return String(d)
  return `${String(dt.getDate()).padStart(2, '0')}/${String(dt.getMonth() + 1).padStart(2, '0')}/${dt.getFullYear()}`
}


const UNASSIGNED = 'No transporter name'
const keyOf = (name) => (name || '').trim().toLowerCase() || '__none__'

export default function VehiclePapers() {
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const [papers, setPapers] = useState([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')

  const selectedKey = params.get('t') ? keyOf(params.get('t')) : null
  const selectedNameParam = params.get('t') || ''

  const load = async () => {
    try {
      setLoading(true)
      const res = await api.get('/vehicle-papers')
      setPapers(res.data.papers || [])
    } catch (e) { console.error('Load vehicle papers', e) }
    finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])

  const handleDelete = async (id) => {
    if (!confirm('Delete this saved paper?')) return
    try {
      await api.delete(`/vehicle-papers/${id}`)
      setPapers(prev => prev.filter(p => p.id !== id))
    } catch (e) { alert(e.response?.data?.msg || 'Delete failed') }
  }

  // ── Group every paper under its transporter (customer name) ──
  const groups = useMemo(() => {
    const map = new Map()
    papers.forEach(p => {
      const k = keyOf(p.customer_name)
      if (!map.has(k)) map.set(k, { key: k, name: (p.customer_name || '').trim() || UNASSIGNED, papers: [] })
      map.get(k).papers.push(p)
    })
    return Array.from(map.values()).map(g => {
      const vehicles = new Set(g.papers.map(p => (p.vehicle_no || '').trim().toUpperCase()).filter(Boolean))
      const latest = g.papers.reduce((m, p) => { const d = new Date(p.paper_date || p.created_at); return d > m ? d : m }, new Date(0))
      return { ...g, vehicles: Array.from(vehicles), latest }
    }).sort((a, b) => a.name.localeCompare(b.name))
  }, [papers])

  const q = search.trim().toLowerCase()
  const matches = (g) => {
    if (!q) return true
    if (g.name.toLowerCase().includes(q)) return true
    return g.papers.some(p => [p.paper_no, p.vehicle_no, p.chassis_no, p.engine_no, p.title]
      .filter(Boolean).some(v => String(v).toLowerCase().includes(q)))
  }
  const visibleGroups = groups.filter(matches)

  const selected = selectedKey
    ? (groups.find(g => g.key === selectedKey) || { key: selectedKey, name: selectedNameParam || UNASSIGNED, papers: [], vehicles: [] })
    : null

  const openTransporter = (name) => setParams({ t: name === UNASSIGNED ? '' : name }, { replace: false })
  const closeTransporter = () => setParams({})
  const createFor = (type, name) => {
    const qs = name && name !== UNASSIGNED ? `?customer=${encodeURIComponent(name)}` : ''
    navigate(`/app/vehicle-papers/new/${type}${qs}`)
  }

  // ════════════════ DETAIL VIEW — one transporter, all four papers ════════════════
  if (selected) {
    const total = selected.papers.length
    return (
      <div className="space-y-5">
        <div className="flex items-center gap-3 flex-wrap">
          <button onClick={closeTransporter} className="p-2 rounded-xl hover:bg-white/5" style={{ color: 'var(--text-muted)' }} title="Back to all transporters"><ArrowLeft size={20} /></button>
          <div className="w-11 h-11 rounded-xl flex items-center justify-center" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', boxShadow: 'var(--shadow-card)' }}>
            <Building2 size={20} style={{ color: 'var(--accent)' }} />
          </div>
          <div className="flex-1 min-w-0">
            <h1 className="text-xl font-bold text-white truncate">{selected.name}</h1>
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
              {total} paper{total === 1 ? '' : 's'}{selected.vehicles.length > 0 && <> · Vehicles: {selected.vehicles.join(', ')}</>}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {Object.values(PAPER_TYPES).map(t => {
            const Icon = t.icon
            const list = selected.papers.filter(p => p.type === t.key)
            return (
              <div key={t.key} className="rounded-2xl overflow-hidden" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', boxShadow: 'var(--shadow-card)' }}>
                <div className="p-4 flex items-center gap-3" style={{ borderBottom: list.length ? '1px solid var(--border)' : 'none' }}>
                  <div className="w-10 h-10 rounded-xl flex items-center justify-center" style={{ background: `${t.accent}1a`, border: `1px solid ${t.accent}40` }}>
                    <Icon size={18} style={{ color: t.accent }} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="font-bold text-white text-sm">{t.label}</div>
                    <div className="text-xs flex items-center gap-1" style={{ color: list.length ? t.accent : 'var(--text-muted)' }}>
                      {list.length ? <><CheckCircle2 size={12} /> {list.length} saved</> : <><Circle size={12} /> Not created yet</>}
                    </div>
                  </div>
                  <button onClick={() => createFor(t.key, selected.name)} className="btn-secondary flex items-center gap-1 text-xs px-3 py-1.5"><Plus size={13} /> Add</button>
                </div>
                {list.map(p => (
                  <div key={p.id} className="px-4 py-3 flex items-center gap-3 hover:bg-white/5 cursor-pointer" style={{ borderTop: '1px solid var(--border)' }}
                    onClick={() => navigate(`/app/vehicle-papers/${p.id}`)}>
                    <div className="flex-1 min-w-0 text-sm">
                      <div className="font-semibold text-white">{p.paper_no || `#${p.id}`} <span className="font-normal text-xs" style={{ color: 'var(--text-muted)' }}>· {fmtDate(p.paper_date)}</span></div>
                      <div className="text-xs truncate" style={{ color: 'var(--text-secondary)' }}>
                        {[p.vehicle_no && `Veh: ${p.vehicle_no}`, p.chassis_no && `Chassis: ${p.chassis_no}`, p.engine_no && `Engine: ${p.engine_no}`].filter(Boolean).join('  ·  ') || '—'}
                      </div>
                    </div>
                    {p.amount ? <div className="text-sm font-semibold text-white whitespace-nowrap">₹{fmtAmount(p.amount)}</div> : null}
                    <button onClick={(e) => { e.stopPropagation(); navigate(`/app/vehicle-papers/${p.id}?view=preview`) }} title="Open / Print" className="p-2 rounded-lg hover:bg-white/10" style={{ color: 'var(--accent)' }}><Printer size={15} /></button>
                    <button onClick={(e) => { e.stopPropagation(); handleDelete(p.id) }} title="Delete" className="p-2 rounded-lg hover:bg-red-500/10" style={{ color: 'var(--neg)' }}><Trash2 size={15} /></button>
                  </div>
                ))}
              </div>
            )
          })}
        </div>
      </div>
    )
  }

  // ════════════════ HUB VIEW — guided wizard + saved papers ════════════════
  return (
    <div className="space-y-6">
      <PageHeader title="Vehicle Papers" subtitle="Enter the party and vehicle once, pick the papers — they fill themselves in, ready to download, print or share." />

      <PaperWizard groups={groups} papers={papers} onCreated={(list) => { if (list.length === 1) navigate(`/app/vehicle-papers/${list[0].id}?view=preview`); else load() }} onOpen={(id) => navigate(`/app/vehicle-papers/${id}?view=preview`)} />

      <div className="flex flex-wrap items-center gap-3 pt-2">
        <h2 className="text-lg font-bold text-white flex-1">Saved papers</h2>
        <div className="relative w-full sm:w-80">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-muted)' }} />
          <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search party, chassis, engine, paper no…"
            className="w-full pl-10 pr-3 py-2.5 rounded-xl text-sm"
            style={{ background: 'var(--bg-input)', border: '1px solid var(--border-input)', color: 'var(--text-primary)', outline: 'none' }} />
        </div>
      </div>

      {loading ? (
        <div className="p-10 text-center text-sm" style={{ color: 'var(--text-muted)' }}>Loading…</div>
      ) : visibleGroups.length === 0 ? (
        <div className="p-10 text-center rounded-2xl" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', boxShadow: 'var(--shadow-card)' }}>
          <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{papers.length === 0 ? 'Nothing saved yet — create your first paper above.' : 'No party matches your search.'}</p>
        </div>
      ) : (
        <div className="space-y-3">
          {visibleGroups.map(g => (
            <div key={g.key} className="rounded-2xl overflow-hidden" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', boxShadow: 'var(--shadow-card)' }}>
              <button onClick={() => openTransporter(g.name)} className="w-full text-left px-4 py-3 flex items-center gap-3 hover:bg-white/5">
                <Building2 size={18} style={{ color: 'var(--accent)' }} />
                <span className="font-bold text-white flex-1 truncate">{g.name}</span>
                <span className="text-xs" style={{ color: 'var(--text-muted)' }}>{g.papers.length} paper{g.papers.length === 1 ? '' : 's'}</span>
              </button>
              {g.papers.slice().sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0)).slice(0, 6).map(p => {
                const t = PAPER_TYPES[p.type]; const Icon = t?.icon || FileText
                return (
                  <div key={p.id} className="px-4 py-2.5 flex items-center gap-3" style={{ borderTop: '1px solid var(--border)' }}>
                    <Icon size={15} style={{ color: t?.accent }} />
                    <div className="flex-1 min-w-0 text-sm">
                      <span className="font-semibold text-white">{t?.short || p.type}</span>
                      <span className="text-xs ml-2" style={{ color: 'var(--text-muted)' }}>{p.paper_no} · {fmtDate(p.paper_date)}</span>
                      <div className="text-xs truncate" style={{ color: 'var(--text-secondary)' }}>
                        {[p.model, p.chassis_no && `Chassis ${p.chassis_no}`, p.engine_no && `Engine ${p.engine_no}`].filter(Boolean).join(' · ') || '—'}
                      </div>
                    </div>
                    <button onClick={() => navigate(`/app/vehicle-papers/${p.id}?view=preview`)} title="Open · download · print · share" className="btn-secondary text-xs px-3 py-1.5 flex items-center gap-1"><Printer size={13} /> Open</button>
                    <button onClick={() => navigate(`/app/vehicle-papers/${p.id}`)} title="Edit" className="p-2 rounded-lg hover:bg-white/10" style={{ color: 'var(--accent)' }}><Pencil size={15} /></button>
                    <button onClick={() => handleDelete(p.id)} title="Delete" className="p-2 rounded-lg hover:bg-red-500/10" style={{ color: 'var(--neg)' }}><Trash2 size={15} /></button>
                  </div>
                )
              })}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

// ═══════════════════════════════════════════════════════════════
// 3-step wizard:  1 Party  →  2 Chassis / Engine / Model  →  3 Pick the paper
// Creating saves the paper (auto-filled) and opens it ready to download/print/share.
// ═══════════════════════════════════════════════════════════════
function PaperWizard({ groups, papers, onCreated, onOpen }) {
  const [step, setStep] = useState(1)
  const [party, setParty] = useState('')
  const [chassis, setChassis] = useState('')
  const [engine, setEngine] = useState('')
  const [model, setModel] = useState('')
  const [types, setTypes] = useState([])
  const [created, setCreated] = useState([])
  const [amount, setAmount] = useState('')
  const [bank, setBank] = useState('')
  const [mrMode, setMrMode] = useState('quick')
  const [customers, setCustomers] = useState([])
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [reading, setReading] = useState(false)
  const [readMsg, setReadMsg] = useState(null) // { tone: 'ok' | 'warn', text }
  const [drag, setDrag] = useState(false)
  const [preview, setPreview] = useState('')
  const [readInfo, setReadInfo] = useState(null) // { conf, candidates, method }

  // Shrink big phone photos before upload (faster, and avoids the size limit)
  const shrink = async (file) => {
    if (!file.type.startsWith('image/') || (file.size < 1.2 * 1024 * 1024)) return file
    try {
      const bmp = await createImageBitmap(file)
      const k = Math.min(1, 2400 / Math.max(bmp.width, bmp.height))
      const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k)
      c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height)
      const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.92))
      return blob ? new File([blob], 'photo.jpg', { type: 'image/jpeg' }) : file
    } catch { return file }
  }

  // Upload an RC / invoice / challan (PDF or photo) → server reads chassis, engine, model → fills the boxes (still editable)
  const readDoc = async (orig) => {
    if (!orig) return
    setReading(true); setReadMsg(null); setReadInfo(null)
    if (preview) URL.revokeObjectURL(preview)
    setPreview(orig.type.startsWith('image/') ? URL.createObjectURL(orig) : '')
    try {
      const file = await shrink(orig)
      const fd = new FormData(); fd.append('file', file)
      const r = (await api.post('/vehicle-papers/extract', fd, { headers: { 'Content-Type': 'multipart/form-data' }, timeout: 120000 })).data
      if (r.chassis_no) setChassis(r.chassis_no)
      if (r.engine_no) setEngine(r.engine_no)
      if (r.model) setModel(r.model)
      setReadInfo({ conf: r.confidence || {}, candidates: r.candidates || [], method: r.method })
      const names = { chassis_no: 'chassis', engine_no: 'engine', model: 'model' }
      const miss = ['chassis_no', 'engine_no', 'model'].filter(k => !r[k]).map(k => names[k])
      if (!r.found?.length) setReadMsg({ tone: 'warn', text: 'Could not find chassis / engine numbers in this file. Try a clearer, straight-on photo with the numbers in focus, or type them below.' })
      else setReadMsg({ tone: miss.length ? 'warn' : 'ok', text: `Filled ${r.found.map(k => names[k]).join(', ')}${miss.length ? ` · not found: ${miss.join(', ')} — please type ${miss.length > 1 ? 'them' : 'it'}` : ''}. Compare with the picture and fix any character that is wrong.` })
    } catch (e) {
      const st = e.response?.status
      setReadMsg({ tone: 'warn', text: e.response?.data?.msg || (st === 404 ? 'The server has not been updated with this feature yet (redeploy the backend on Render). You can type the details below.' : e.code === 'ECONNABORTED' ? 'Reading took too long — the server may be waking up. Try again in a minute, or type the details below.' : 'Could not read this file. Please type the details below.') })
    } finally { setReading(false) }
  }
  const low = (k) => readInfo?.conf?.[k] !== undefined && readInfo.conf[k] < 0.75

  useEffect(() => { api.get('/customers').then(r => setCustomers(r.data.customers || [])).catch(() => {}) }, [])

  const names = useMemo(() => {
    const set = new Map()
    customers.forEach(c => c.name && set.set(c.name.trim().toLowerCase(), c.name.trim()))
    groups.forEach(g => g.name !== UNASSIGNED && set.set(g.name.toLowerCase(), g.name))
    return Array.from(set.values()).sort((a, b) => a.localeCompare(b))
  }, [customers, groups])

  // vehicles already entered for this party → one-tap autofill
  const knownVehicles = useMemo(() => {
    const k = keyOf(party); const seen = new Map()
    papers.filter(p => keyOf(p.customer_name) === k && (p.chassis_no || p.engine_no)).forEach(p => {
      const id = `${p.chassis_no}|${p.engine_no}`
      if (!seen.has(id)) seen.set(id, { chassis: p.chassis_no || '', engine: p.engine_no || '', model: p.model || '' })
    })
    return Array.from(seen.values()).slice(0, 4)
  }, [papers, party])

  const upper = (v) => v.toUpperCase()
  const canNext1 = party.trim().length > 0
  const canNext2 = chassis.trim() && engine.trim()
  const steps = [['1', 'Party'], ['2', 'Vehicle'], ['3', 'Paper']]

  const reset = () => { setStep(1); setParty(''); setChassis(''); setEngine(''); setModel(''); setTypes([]); setCreated([]); setAmount(''); setBank(''); setErr('') }

  const toggleType = (k) => setTypes(prev => prev.includes(k) ? prev.filter(x => x !== k) : [...prev, k])
  const ORDER = ['form_22a', 'vahan', 'form_17', 'money_receipt']

  const create = async () => {
    if (!types.length) return
    setBusy(true); setErr('')
    const c = customers.find(x => (x.name || '').trim().toLowerCase() === party.trim().toLowerCase())
    const made = []; const failed = []
    for (const type of ORDER.filter(t => types.includes(t))) {   // one at a time so numbering stays in sequence
      try {
        let paper_no = ''
        try { paper_no = (await api.get('/vehicle-papers/next-number', { params: { type } })).data.nextNumber || '' } catch { /* optional */ }
        const res = await api.post('/vehicle-papers', {
          type, paper_no, paper_date: new Date().toISOString().slice(0, 10),
          customer_id: c?.id || null, customer_name: party.trim(),
          customer_address: c?.address || '', customer_gstin: c?.gstin || '', customer_phone: c?.phone || '',
          chassis_no: chassis.trim(), engine_no: engine.trim(), model: model.trim(), vehicle_no: '',
          amount: type === 'money_receipt' && amount ? Number(amount) : null,
          data: type === 'money_receipt' ? { hypothecation: bank.trim(), mrMode } : {},
        })
        made.push({ id: res.data.paper.id, type })
      } catch (e) { failed.push(PAPER_TYPES[type].short) }
    }
    setBusy(false)
    if (failed.length) setErr(`Could not create: ${failed.join(', ')}. Please try again for those.`)
    if (made.length) { setCreated(made); onCreated(made) }
  }

  const inputStyle = { background: 'var(--bg-input)', border: '1px solid var(--border-input)', color: 'var(--text-primary)', outline: 'none' }
  const label = 'block text-xs font-semibold mb-1.5'

  return (
    <div className="rounded-2xl p-5 md:p-6" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', boxShadow: 'var(--shadow-card)' }}>
      {/* stepper */}
      <div className="flex items-center gap-2 mb-6">
        {steps.map(([n, name], i) => {
          const done = step > i + 1, active = step === i + 1
          return (
            <div key={n} className="flex items-center gap-2 flex-1 last:flex-none">
              <div className="flex items-center gap-2">
                <span className="w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold"
                  style={{ background: done || active ? 'var(--accent)' : 'var(--bg-input)', color: done || active ? '#fff' : 'var(--text-muted)', border: '1px solid var(--border)' }}>
                  {done ? <Check size={14} /> : n}
                </span>
                <span className="text-sm font-semibold hidden sm:inline" style={{ color: active ? 'var(--text-primary)' : 'var(--text-muted)' }}>{name}</span>
              </div>
              {i < steps.length - 1 && <div className="h-px flex-1" style={{ background: 'var(--border)' }} />}
            </div>
          )
        })}
      </div>

      {step === 1 && (
        <div className="space-y-4 max-w-xl">
          <div>
            <label className={label} style={{ color: 'var(--text-muted)' }}>Party name</label>
            <input autoFocus value={party} onChange={e => setParty(upper(e.target.value))} list="vp-parties"
              onKeyDown={e => e.key === 'Enter' && canNext1 && setStep(2)}
              placeholder="e.g. SHIV TRANSPORT" className="w-full px-4 py-3 rounded-xl text-base font-semibold" style={inputStyle} />
            <datalist id="vp-parties">{names.map(n => <option key={n} value={n.toUpperCase()} />)}</datalist>
            <p className="text-xs mt-1.5" style={{ color: 'var(--text-muted)' }}>Pick an existing customer or type a new one.</p>
          </div>
          <button disabled={!canNext1} onClick={() => setStep(2)} className="btn-primary flex items-center gap-2 disabled:opacity-40">Next <ArrowRight size={16} /></button>
        </div>
      )}

      {step === 2 && (
        <div className="space-y-4 max-w-xl">
          <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>Party: <b className="text-white">{party}</b></p>
          {knownVehicles.length > 0 && (
            <div>
              <p className={label} style={{ color: 'var(--text-muted)' }}>Used before for this party — tap to fill</p>
              <div className="flex flex-wrap gap-2">
                {knownVehicles.map((v, i) => (
                  <button key={i} type="button" onClick={() => { setChassis(v.chassis); setEngine(v.engine); setModel(v.model) }}
                    className="text-xs px-3 py-1.5 rounded-lg text-left" style={{ background: 'var(--bg-input)', border: '1px solid var(--border-input)', color: 'var(--text-secondary)' }}>
                    {v.model || 'Vehicle'} · {v.chassis.slice(-8)}
                  </button>
                ))}
              </div>
            </div>
          )}
          <div onDragOver={e => { e.preventDefault(); setDrag(true) }} onDragLeave={() => setDrag(false)}
            onDrop={e => { e.preventDefault(); setDrag(false); readDoc(e.dataTransfer.files?.[0]) }}
            className="rounded-xl p-4 text-center" style={{ border: `2px dashed ${drag ? 'var(--accent)' : 'var(--border-input)'}`, background: 'var(--bg-input)' }}>
            <label className="cursor-pointer block">
              <input type="file" accept="application/pdf,image/*" className="hidden" data-testid="doc-upload" disabled={reading}
                onChange={e => { readDoc(e.target.files?.[0]); e.target.value = '' }} />
              {reading
                ? <span className="inline-flex items-center gap-2 text-sm" style={{ color: 'var(--text-secondary)' }}><Loader2 size={16} className="animate-spin" /> Reading document…</span>
                : <span className="inline-flex flex-col items-center gap-1 text-sm" style={{ color: 'var(--text-secondary)' }}>
                    <UploadCloud size={22} style={{ color: 'var(--accent)' }} />
                    <b style={{ color: 'var(--text-bright)' }}>Upload RC / invoice to auto-fill</b>
                    <span className="text-xs">PDF or photo — chassis, engine &amp; model are detected for you</span>
                  </span>}
            </label>
          </div>
          {readMsg && <p role="status" className="text-xs" style={{ color: readMsg.tone === 'ok' ? 'var(--pos)' : 'var(--warn)' }}>{readMsg.text}</p>}
          {preview && <a href={preview} target="_blank" rel="noreferrer" title="Open full size"><img src={preview} alt="Uploaded document" className="rounded-lg" style={{ maxHeight: 150, border: '1px solid var(--border)' }} /></a>}
          {readInfo?.candidates?.length > 0 && (
            <div className="text-xs" style={{ color: 'var(--text-muted)' }}>Other numbers seen on the paper (tap to use):
              <div className="flex flex-wrap gap-2 mt-1">
                {readInfo.candidates.map(c => (
                  <span key={c} className="inline-flex items-center gap-1 rounded-full px-2 py-1" style={{ border: '1px solid var(--border)' }}>
                    <code>{c}</code>
                    <button type="button" className="underline" onClick={() => setChassis(c)}>chassis</button>
                    <button type="button" className="underline" onClick={() => setEngine(c)}>engine</button>
                  </span>))}
              </div>
            </div>)}
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>…or type the details yourself:</p>
          <div>
            <label className={label} style={{ color: 'var(--text-muted)' }}>Chassis no.{low('chassis_no') && <span style={{ color: 'var(--warn)', textTransform: 'none', marginLeft: 6 }}>· please double-check</span>}</label>
            <input autoFocus value={chassis} onChange={e => setChassis(upper(e.target.value.replace(/\s/g, '')))} placeholder="MAT566136T1H24001"
              className="w-full px-4 py-2.5 rounded-xl text-sm font-mono tracking-wide" style={inputStyle} />
          </div>
          <div>
            <label className={label} style={{ color: 'var(--text-muted)' }}>Engine no.{low('engine_no') && <span style={{ color: 'var(--warn)', textTransform: 'none', marginLeft: 6 }}>· please double-check</span>}</label>
            <input value={engine} onChange={e => setEngine(upper(e.target.value.replace(/\s/g, '')))} placeholder="B6.7B62320D14162H64616434"
              className="w-full px-4 py-2.5 rounded-xl text-sm font-mono tracking-wide" style={inputStyle} />
          </div>
          <div>
            <label className={label} style={{ color: 'var(--text-muted)' }}>Model no.{low('model') && <span style={{ color: 'var(--warn)', textTransform: 'none', marginLeft: 6 }}>· please double-check</span>}</label>
            <input value={model} onChange={e => setModel(upper(e.target.value))} placeholder="TATA SIGNA 4832 BSVI 10X2"
              onKeyDown={e => e.key === 'Enter' && canNext2 && setStep(3)}
              className="w-full px-4 py-2.5 rounded-xl text-sm" style={inputStyle} />
          </div>
          <div className="flex items-center gap-2">
            <button onClick={() => setStep(1)} className="btn-secondary flex items-center gap-2"><ArrowLeft size={16} /> Back</button>
            <button disabled={!canNext2} onClick={() => setStep(3)} className="btn-primary flex items-center gap-2 disabled:opacity-40">Next <ArrowRight size={16} /></button>
          </div>
        </div>
      )}

      {step === 3 && created.length > 0 && (
        <div className="space-y-4">
          <p className="text-sm font-semibold text-white flex items-center gap-2"><Check size={16} style={{ color: 'var(--pos)' }} /> {created.length} papers created for {party}</p>
          <div className="grid sm:grid-cols-2 gap-2">
            {created.map(c => { const t = PAPER_TYPES[c.type]; const Icon = t.icon; return (
              <button key={c.id} onClick={() => onOpen(c.id)} className="flex items-center gap-3 p-3 rounded-xl text-left" style={{ background: 'var(--bg-input)', border: `1px solid ${t.accent}55` }}>
                <Icon size={18} style={{ color: t.accent }} /><span className="flex-1 font-semibold text-white text-sm">{t.label}</span><span className="text-xs" style={{ color: 'var(--accent)' }}>Open · print · share →</span>
              </button>) })}
          </div>
          {err && <p className="text-sm" style={{ color: 'var(--neg)' }}>{err}</p>}
          <button onClick={reset} className="btn-secondary">Create more papers</button>
        </div>
      )}

      {step === 3 && created.length === 0 && (
        <div className="space-y-5">
          <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
            <b className="text-white">{party}</b> · {model || 'Model —'} · Chassis {chassis} · Engine {engine}
          </p>
          <div>
            <p className={label} style={{ color: 'var(--text-muted)' }}>Which papers do you want? Select one or more — all are created together.</p>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              {[['form_22a', 'Form 22'], ['vahan', 'Vahan'], ['form_17', 'Form 17'], ['money_receipt', 'Money Margin']].map(([k, name]) => {
                const t = PAPER_TYPES[k]; const Icon = t.icon; const on = types.includes(k)
                return (
                  <button key={k} type="button" onClick={() => toggleType(k)} className="text-left p-4 rounded-2xl transition-all relative"
                    style={{ background: on ? `${t.accent}1f` : 'var(--bg-input)', border: `1.5px solid ${on ? t.accent : 'var(--border-input)'}` }}>
                    <span className="absolute top-3 right-3 w-5 h-5 rounded-md flex items-center justify-center" style={{ background: on ? t.accent : 'transparent', border: `1.5px solid ${on ? t.accent : 'var(--text-muted)'}` }}>{on && <Check size={13} color="#fff" />}</span>
                    <Icon size={22} style={{ color: t.accent }} />
                    <div className="font-bold text-white mt-2">{name}</div>
                    <div className="text-[11px] mt-0.5 leading-snug" style={{ color: 'var(--text-muted)' }}>{k === 'form_22a' ? 'Tanker body certificate' : k === 'vahan' ? 'Vahan paper + chassis/engine' : k === 'form_17' ? 'Form 17 + chassis/engine' : 'Margin money receipt'}</div>
                  </button>
                )
              })}
            </div>
          </div>

          {types.includes('money_receipt') && (
            <div className="max-w-xl space-y-3">
              <p className={label} style={{ color: 'var(--text-muted)' }}>Money Margin — how do you want to make it?</p>
              <div className="grid grid-cols-2 gap-2">
                {[['quick', 'Ready-made wording', 'Just add the money and details'], ['custom', 'Write my own', 'Edit the whole receipt text']].map(([m, name, hint]) => (
                  <button key={m} type="button" onClick={() => setMrMode(m)} className="text-left p-3 rounded-xl"
                    style={{ background: mrMode === m ? 'rgba(var(--accent-rgb),0.12)' : 'var(--bg-input)', border: `1.5px solid ${mrMode === m ? 'var(--accent)' : 'var(--border-input)'}` }}>
                    <div className="text-sm font-bold text-white">{name}</div>
                    <div className="text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>{hint}</div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {types.includes('money_receipt') && (
            <div className="grid sm:grid-cols-2 gap-3 max-w-xl">
              <div>
                <label className={label} style={{ color: 'var(--text-muted)' }}>Amount received (Rs.)</label>
                <input type="number" value={amount} onChange={e => setAmount(e.target.value)} placeholder="500000" className="w-full px-4 py-2.5 rounded-xl text-sm" style={inputStyle} />
              </div>
              <div>
                <label className={label} style={{ color: 'var(--text-muted)' }}>Hypothecation bank</label>
                <input value={bank} onChange={e => setBank(upper(e.target.value))} placeholder="STATE BANK OF INDIA" className="w-full px-4 py-2.5 rounded-xl text-sm" style={inputStyle} />
              </div>
            </div>
          )}

          {err && <p className="text-sm" style={{ color: 'var(--neg)' }}>{err}</p>}
          <div className="flex flex-wrap items-center gap-2">
            <button onClick={() => setStep(2)} className="btn-secondary flex items-center gap-2"><ArrowLeft size={16} /> Back</button>
            <button disabled={!types.length || busy} onClick={create} className="btn-primary btn-shine flex items-center gap-2 disabled:opacity-40">
              {busy ? <Loader2 size={16} className="animate-spin" /> : <Sparkles size={16} />} {busy ? 'Filling in…' : types.length > 1 ? `Create ${types.length} papers` : 'Create paper'}
            </button>
            <button onClick={reset} className="text-xs underline ml-2" style={{ color: 'var(--text-muted)' }}>Start over</button>
          </div>
        </div>
      )}
    </div>
  )
}
