import { useId } from 'react'
import { Landmark, Building2, Mail, Phone, Globe, Database, MessageCircle } from 'lucide-react'
import { src } from '../lib/core.mjs'
export function Brand() {
  return (
    <div className="brand">
      <svg width="37" height="37" viewBox="0 0 40 40" fill="currentColor">
        <path d="M1 35 17 4h8L9 35zm12-7 13-23 13 30h-9l-6-14-4 7z" />
        <path d="M11 35l2-4h12l2 4z" />
      </svg>
      <div>Aarti Enterprise</div>
    </div>
  )
}
export function Source({ id }) {
  const s = src(id)
  const I =
    { inbox: Mail, website: Globe, call: Phone, crm: Database, whatsapp: MessageCircle, official: Building2 }[
      id
    ] || Landmark
  return (
    <span className={'source ' + id}>
      {id === 'gem' ? (
        <svg width="18" height="18" viewBox="0 0 20 20">
          {['#296bc1', '#e44731', '#f9b320', '#08a389'].map((c, i) => (
            <path key={i} fill={c} transform={'rotate(' + i * 90 + ' 10 10)'} d="M10 0 15 6 10 10 6 5Z" />
          ))}
        </svg>
      ) : id === 'indiamart' ? (
        <svg width="18" height="18" viewBox="0 0 22 22">
          <g fill="#e72739">
            <path d="M2 10 7 5l5 3 4-4 4 3v11l-6-3V9l-3 3-5-3v10l-4-2Z" />
            <circle cx="5" cy="4" r="2.4" />
          </g>
        </svg>
      ) : id === 'justdial' ? (
        <b style={{ color: '#2172c3' }}>
          J<span style={{ color: '#f48a24' }}>d</span>
        </b>
      ) : id === 'whatsapp' ? (
        <svg width="17" height="17" viewBox="0 0 22 22">
          <path d="M2 20l1-5A9.5 9.5 0 1 1 7 19Z" fill="#18b866" />
          <path d="M7 6c-2 0-2 4 1 7s7 4 8 1c0-1-2-3-3-2l-1 1-3-3 1-1-2-3z" fill="white" />
        </svg>
      ) : (
        <I size={16} strokeWidth={1.9} />
      )}
      <span>{s.name}</span>
    </span>
  )
}
export function Steel({ kind }) {
  const uid = useId().replaceAll(':', '')
  const grad = (x) => 'url(#' + uid + x + ')'
  const tube = kind === 'Pipe' || kind === 'Tube' || kind === 'Bar'
  const coil = kind === 'Coil'
  return (
    <svg aria-hidden className="steel" viewBox="0 0 100 82" fill="none">
      <defs>
        {[
          ['metal', ['#647280', '#e4eaf0', '#aab6c2', '#f9fcff', '#bec9d4', '#6d7e8f']],
          ['edge', ['#718394', '#c3cdd6', '#556678', '#f5f8fd', '#4e6174']],
          ['tube', ['#718398', '#c6d1df', '#fff', '#c6d1da', '#8797a7', '#455769', '#9baaba', '#4a5b6d']],
          ['hole', ['#172636', '#304050', '#8fa2b2', '#1d3143']],
          ['rim', ['#dbe4ec', '#728496', '#fafcfd', '#8193a2']],
        ].map(([name, cols]) => (
          <linearGradient
            key={name}
            id={uid + name}
            x1="0"
            y1="0"
            x2={name === 'tube' ? '.1' : '1'}
            y2={name === 'edge' ? '0' : '1'}
          >
            {cols.map((color, i) => (
              <stop key={color + i} offset={i / (cols.length - 1)} stopColor={color} />
            ))}
          </linearGradient>
        ))}
      </defs>
      {tube ? (
        <g transform="rotate(-23 50 41)">
          {(kind === 'Tube'
            ? [
                [10, 17],
                [30, 17],
                [10, 38],
                [30, 38],
              ]
            : [
                [10, 25],
                [29, 25],
                [48, 25],
                [19, 41],
                [38, 41],
                [29, 57],
              ]
          ).map(([x, y], j) =>
            kind === 'Tube' ? (
              <g key={j} transform={'translate(' + x + ' ' + y + ')'}>
                <path d="M0 0h49l17 7v20H17L0 20Z" fill={grad('tube')} />
                <path d="M0 0h49l17 7H17Z" fill={grad('metal')} />
                <path d="M0 0l17 7v20L0 20z" fill={grad('rim')} />
                <path d="M3 4l11 5v14L3 18z" fill={grad('hole')} />
              </g>
            ) : (
              <g key={j} transform={'translate(' + x + ' ' + y + ')'}>
                <path d="M0 -10.5h42q9 0 9 10.5T42 10.5H0Z" fill={grad('tube')} />
                <ellipse rx="8.7" ry="10.6" fill={grad('rim')} />
                {kind !== 'Bar' && <ellipse rx="6.5" ry="8.4" fill={grad('hole')} />}
              </g>
            ),
          )}
        </g>
      ) : coil ? (
        <g transform="rotate(-18 50 41)">
          <path d="M32 10H70C101 10 101 70 70 70H32Z" fill={grad('tube')} />
          <ellipse cx="32" cy="40" rx="24" ry="30" fill={grad('rim')} />
          {Array.from({ length: 8 }, (_, i) => (
            <ellipse
              key={i}
              cx="32"
              cy="40"
              rx={23 - i * 1.6}
              ry={29 - i * 2}
              stroke="#637480"
              strokeWidth=".7"
            />
          ))}
          <ellipse cx="32" cy="40" rx="10" ry="13" fill={grad('hole')} />
          <path d="M32 69H70l26 6H50z" fill={grad('metal')} />
        </g>
      ) : (
        <g>
          {Array.from({ length: kind === 'Plate' ? 3 : 6 }, (_, i) => (
            <g key={i} transform={'translate(0 ' + (23 - i * (kind === 'Plate' ? 9 : 4)) + ')'}>
              <path
                d={kind === 'Plate' ? 'M3 33 60 10 97 23v8L40 56 3 41Z' : 'M3 33 60 10 97 23v3.8L40 52 3 37Z'}
                fill={grad('edge')}
                stroke="#495d71"
                strokeWidth=".8"
              />
              <path d="M3 33 59 9 97 23 40 48Z" fill={grad('metal')} stroke="#e0e8ef" strokeWidth=".8" />
              {i === (kind === 'Plate' ? 2 : 5) &&
                Array.from({ length: 18 }, (_, k) => (
                  <path
                    key={k}
                    d={'M' + (6 + k * 1.8) + ' ' + (33 + k * 0.73) + 'l54 -23'}
                    stroke="#fff"
                    strokeWidth=".35"
                    opacity=".45"
                  />
                ))}
            </g>
          ))}
        </g>
      )}
    </svg>
  )
}
export function Mill() {
  return (
    <svg className="mill" viewBox="0 0 240 184" fill="none" aria-hidden>
      <defs>
        <linearGradient id="fade" x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="#142036" stopOpacity="0" />
          <stop offset="1" stopColor="#101c2e" />
        </linearGradient>
        <linearGradient id="sun" x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="#ff7839" />
          <stop offset="1" stopColor="#e16931" stopOpacity=".15" />
        </linearGradient>
      </defs>
      <circle cx="170" cy="83" r="44" fill="url(#sun)" opacity=".9" />
      <g stroke="#526279" strokeWidth=".85">
        <path d="M0 90h45l7-10h12l4 9h30l10-9h13l6 12h36v-6h60l17 10v69H0z" fill="#25344a" />
        <path d="M2 112h236M2 100h236M201 86V53l3-22h3l4 55M162 91V76l4-50h3l4 60" fill="#26374e" />
        <path
          d="M162 47h10m-9 4h9m28 12h12m-10-5h10M120 105V41h36v64m-33-52h30m-30 3h30m-30 18h30M123 75l30-19m-30 0 30 19M125 40v-7h25v7"
          fill="#17263b"
        />
        <path
          d="m-9 58 46 23v9l63 28M-4 50l46 24v8l63 27M4 54v11l10-6v10l10-5v10l10-5v10M0 84h25l39 17v50H0"
          fill="#19293f"
        />
        {[50, 72, 94].map((x, i) => (
          <g key={i} transform={'translate(' + x + ' ' + i * 8 + ')'}>
            <path d="M0 103V51h-2v-5h2L2 9h6l2 37h2v5h-2v60Z" fill="#17273e" />
            <path d="M2 17h6M2 22h6M0 46h11M0 51h10M-2 70h14m-1 4H-2M3 52v55" />
          </g>
        ))}
        <path d="m-5 112 54-16 32 8v55H0zm86 2 20-6 58 17v37H80zm67 8 62-30 33 12v62h-95z" fill="#17253b" />
        <path d="M-5 115l54-16v64m4-62v57m6-54v54m6-52v52m6-50v50m6-48v48M148 126l62-30v65m4-63v63m6-60v60m6-58v58m6-56v56M102 109v50m4-49v49" />
        {Array.from({ length: 7 }, (_, i) => (
          <path
            key={i}
            d={
              'M' +
              i * 6 +
              ' ' +
              (120 - i * 1.7) +
              'l4-1v7l-4 1zM' +
              (155 + i * 7) +
              ' ' +
              (129 - i * 3.3) +
              'l5-2v7l-5 2z'
            }
            fill="#526477"
          />
        ))}
        <path
          d="M140 139v-22h-3v-5h3V82h8v30h3v5h-3v22M-10 141h144q7 0 7 7v16m-151-18h144q2 0 2 2v18"
          fill="#152235"
        />
        <path d="M8 32h20l9 2h14m48-15h13l10 2h25M0 40h30m103-10h17m68 23h22m-28 5h22" stroke="#38495d" />
      </g>
      <path d="M0 126h240v58H0z" fill="url(#fade)" />
    </svg>
  )
}
