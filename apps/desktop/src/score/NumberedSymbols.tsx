import { numberedPitch, type PrintedNote } from './numbered'

export function NumberedSignature() {
  return (
    <svg
      className="signature numbered-signature"
      viewBox="0 0 94 160"
      aria-label="1 等于 C，四四拍"
    >
      <text x="24" y="79" textAnchor="middle">
        1=C
      </text>
      <text x="65" y="67" textAnchor="middle">
        4
      </text>
      <path d="M55 72h20" stroke="currentColor" strokeWidth="1.8" />
      <text x="65" y="93" textAnchor="middle">
        4
      </text>
      <path d="M93 37v67" stroke="currentColor" />
    </svg>
  )
}

export function NumberedNote({ note }: { note: PrintedNote }) {
  const { key, rest, tied, figure } = note
  const { digit, octave } = numberedPitch(key.midi)
  if (!figure) return null
  return (
    <g className="numbered-note" fill="currentColor">
      {figure.symbols.map(({ x, width, lines, dash, dotted, tie }, i) => {
        const sharp = key.black && !rest
        const scale = Math.min(1, width / ((sharp ? 34 : 23) + (dotted ? 4 : 0)))
        const dy = octave > 0 ? 52 : 94 + 5 * lines
        const arc = tie ? figure.symbols[i - 1]!.x - x : -Math.min(width / 2, 21)
        const top = 48 - Math.max(0, octave) * 5
        return (
          <g key={i} transform={`translate(${x - figure.x} 0)`}>
            {(tie || (tied && i === 0)) && (
              <path
                d={`M${arc} ${top}q${-arc / 2} -11 ${-arc} 0`}
                aria-label="延音"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
              />
            )}
            {dash ? (
              <path d="M-8 72h16" stroke="currentColor" strokeWidth="2.5" aria-label="延长一拍" />
            ) : (
              <g
                transform={`translate(0 72) scale(${scale}) translate(${(sharp ? 5 : 0) - (dotted ? 2 : 0)} -72)`}
              >
                {sharp && (
                  <text className="numbered-sharp" textAnchor="middle" x="-17" y="66">
                    ♯
                  </text>
                )}
                <text className="numbered-digit" textAnchor="middle" y="82">
                  {rest ? 0 : digit}
                </text>
                {dotted && <circle cx="12" cy="72" r="2.1" />}
                {Array.from({ length: lines }, (_, line) => (
                  <path
                    key={line}
                    stroke="currentColor"
                    strokeWidth="2"
                    d={`M-10 ${89 + line * 5}h20`}
                  />
                ))}
                {!rest &&
                  Array.from({ length: Math.abs(octave) }, (_, dot) => (
                    <circle key={dot} cy={dy - Math.sign(octave) * dot * 6} r="2" />
                  ))}
              </g>
            )}
          </g>
        )
      })}
    </g>
  )
}
