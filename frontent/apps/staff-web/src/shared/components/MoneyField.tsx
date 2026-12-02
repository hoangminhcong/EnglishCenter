import { Minus, Plus } from 'lucide-react'
import { formatVnd } from '@english-center/utils'

interface MoneyFieldProps {
  id: string
  label: string
  value: string
  step: number
  onChange: (value: string) => void
}

const buttonClass = 'inline-flex w-9 shrink-0 items-center justify-center border-l border-[#DCEAF3] text-[#2878B8] hover:bg-[#EAF6FD] focus-visible:outline-2 disabled:text-[#A8B6C2]'

export function MoneyField({ id, label, value, step, onChange }: MoneyFieldProps) {
  const amount = Number(value)
  function changeBy(delta: number) {
    const next = Math.max(0, amount + delta)
    if (Number.isSafeInteger(next)) onChange(next ? String(next) : '')
  }

  return <div>
    <label htmlFor={id} className="mb-1.5 block text-xs font-bold uppercase tracking-wide text-[#243B53]">{label}</label>
    <div className="flex overflow-hidden rounded-xl border border-[#DCEAF3] bg-white focus-within:border-[#75BDEB] focus-within:ring-2 focus-within:ring-[#EAF6FD]">
      <input id={id} type="text" inputMode="numeric" role="spinbutton" aria-valuemin={0} aria-valuenow={amount}
        value={value} placeholder="0" autoComplete="off" className="min-w-0 flex-1 px-3.5 py-2.5 text-sm text-[#243B53] tabular-nums outline-none"
        onChange={event => {
          const raw = event.currentTarget.value
          if (/^[0-9]*$/.test(raw) && Number.isSafeInteger(Number(raw))) onChange(raw)
        }}
        onBlur={() => { if (value) onChange(amount ? String(amount) : '') }}
        onKeyDown={event => {
          if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
            event.preventDefault()
            changeBy(event.key === 'ArrowUp' ? step : -step)
          }
        }} />
      <button type="button" className={buttonClass} aria-label={`Giảm ${formatVnd(step)} – ${label}`}
        title={`Giảm ${formatVnd(step)}`} disabled={amount === 0} onClick={() => changeBy(-step)}>
        <Minus size={15} aria-hidden="true" />
      </button>
      <button type="button" className={buttonClass} aria-label={`Tăng ${formatVnd(step)} – ${label}`}
        title={`Tăng ${formatVnd(step)}`} disabled={!Number.isSafeInteger(amount + step)} onClick={() => changeBy(step)}>
        <Plus size={15} aria-hidden="true" />
      </button>
    </div>
  </div>
}
