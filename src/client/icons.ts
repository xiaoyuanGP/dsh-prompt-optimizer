import type { ReactLike, ReactNode } from './types.ts'

export interface IconSet {
  SparkleIcon: () => ReactNode
  CheckIcon: () => ReactNode
  CloseIcon: () => ReactNode
}

export function createIcons(React: ReactLike): IconSet {
  const h = React.createElement

  function SparkleIcon(): ReactNode {
    return h(
      'svg',
      {
        className: 'dsh-po-icon',
        viewBox: '0 0 16 16',
        width: 14,
        height: 14,
        fill: 'none',
        'aria-hidden': 'true',
        focusable: 'false',
      },
      h('path', {
        d: 'M6.5 1.6l1.15 3.25L10.9 6 7.65 7.15 6.5 10.4 5.35 7.15 2.1 6l3.25-1.15L6.5 1.6z',
        fill: 'currentColor',
      }),
      h('path', {
        d: 'M12 9.4l.65 1.85 1.85.65-1.85.65L12 14.4l-.65-1.85-1.85-.65 1.85-.65L12 9.4z',
        fill: 'currentColor',
        opacity: '0.75',
      })
    )
  }

  function CheckIcon(): ReactNode {
    return h(
      'svg',
      {
        className: 'dsh-po-icon',
        viewBox: '0 0 16 16',
        width: 14,
        height: 14,
        fill: 'none',
        'aria-hidden': 'true',
        focusable: 'false',
      },
      h('path', {
        d: 'M3 8.4l3.1 3.1L13 4.6',
        stroke: 'currentColor',
        strokeWidth: 1.8,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
      })
    )
  }

  function CloseIcon(): ReactNode {
    return h(
      'svg',
      {
        viewBox: '0 0 16 16',
        width: 12,
        height: 12,
        fill: 'none',
        'aria-hidden': 'true',
        focusable: 'false',
      },
      h('path', {
        d: 'M3.5 3.5l9 9M12.5 3.5l-9 9',
        stroke: 'currentColor',
        strokeWidth: 1.6,
        strokeLinecap: 'round',
      })
    )
  }

  return { SparkleIcon, CheckIcon, CloseIcon }
}
