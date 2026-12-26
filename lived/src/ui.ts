// Words and small marks over the picture. All of it is plain DOM.
const el = (id: string) => document.getElementById(id)!
export const parts = { stage: el('stage'), view: el('view') as HTMLCanvasElement, mend: el('mend'), hum: el('hum'), menu: el('menu'), pause: el('pause') }
const line = el('say'), dots = el('dots'), keys = el('keys'), clock = el('clock'), title = el('title'), list = el('list'), glass = el('glass')
dots.innerHTML = '<i></i>'.repeat(17)

// Captions wait their turn, so nothing is ever cut off before it can be read.
let queue: string[] = [], showing = 0, ends = 0, quiet = 0
/** `now` puts it ahead of everything else, for things the player has just done. */
export const say = (text: string, now = false) => {
  if (queue.includes(text) || (showing > 0 && line.textContent === text)) return
  if (now) { queue.unshift(text); ends = 0 } else queue.push(text)
}
export const hush = () => { queue = []; showing = 0; ends = 0; line.classList.remove('on') }
export const captionBusy = () => queue.length > 0 || showing > 0
export const stepCaptions = (dt: number) => {
  if (showing > 0) {
    showing -= dt
    // Leave early if someone is waiting and this one has been up long enough.
    if (showing <= 0 || (queue.length && (ends -= dt) <= 0)) { showing = 0; quiet = 0.45; line.classList.remove('on') }
    return
  }
  if ((quiet -= dt) > 0 || !queue.length) return
  const text = queue.shift()!
  line.textContent = text
  line.classList.add('on')
  showing = 2.6 + text.length * 0.062
  ends = 1.3 + text.length * 0.045
}

let lit = -1
export const setDots = (n: number, on: boolean, tune: boolean) => {
  dots.classList.toggle('on', on); dots.classList.toggle('tune', tune)
  const k = Math.min(17, Math.round(n))
  if (k === lit) return
  lit = k
  ;[...dots.children].forEach((d, i) => d.classList.toggle('lit', i < k))
}
export const showKeys = (on: boolean) => keys.classList.toggle('on', on)
export const callKey = (key: 'mend' | 'hum', on: boolean) => parts[key].classList.toggle('call', on)

const two = (n: number) => String(Math.floor(n)).padStart(2, '0')
export const clockText = (seconds: number) => { const s = ((Math.floor(seconds) % 86400) + 86400) % 86400; return `${two(s / 3600)}:${two((s / 60) % 60)}` }
export const showClock = (text: string | null) => { clock.classList.toggle('on', text !== null); if (text !== null) clock.textContent = text }

export const showTitle = (on: boolean) => title.classList.toggle('off', !on)
/** Replaces the instructions, for the one thing that can stop the game from starting. */
export const apologise = (text: string) => { el('help').textContent = text }
export const setMenu = (items: [string, () => void][]) => {
  parts.menu.replaceChildren(...items.map(([label, run]) => {
    const b = document.createElement('button')
    b.textContent = label
    b.addEventListener('pointerdown', e => e.stopPropagation())
    b.addEventListener('click', run)
    return b
  }))
  parts.menu.querySelector('button')?.focus()
}

/** The crew list: names one by one, then perhaps a verdict. */
export const writeList = (rows: readonly string[], verdict: string | null) => {
  glass.style.transition = 'none'
  glass.classList.remove('turned')
  void glass.offsetWidth
  glass.style.transition = ''
  glass.replaceChildren(...[...rows, ...(verdict ? [verdict] : [])].map(r => { const p = document.createElement('p'); p.textContent = r; if (r === verdict) p.className = 'verdict'; return p }))
  list.classList.add('on')
}
export const revealRow = (i: number) => glass.children[i]?.classList.add('on')
export const turnGlass = () => glass.classList.add('turned')
export const hideList = () => list.classList.remove('on')
