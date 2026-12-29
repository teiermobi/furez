import { useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { FADING } from '../lib/motion';
import { useUi } from '../lib/store';

type Tone = 'plain' | 'primary' | 'danger' | 'quiet';

/*
 * Buttons as on the camera's installer: the key to press now is filled with the accent, a second one has a thin line,
 * and whatever only sits at the edge of a page is a plain word. Danger is for the one press that deletes.
 */
const OFF = 'disabled:border disabled:border-line disabled:bg-transparent disabled:text-faint';
const TONES: Record<Tone, string> = {
  plain:
    'border border-line-strong px-5 text-plain hover:border-faint hover:text-chalk disabled:border-line disabled:text-faint',
  primary: `bg-accent px-5 text-black hover:brightness-110 ${OFF}`,
  danger: `bg-warn px-5 text-black hover:brightness-110 ${OFF}`,
  quiet: 'px-3 text-dim hover:text-chalk disabled:opacity-40',
};

export function Button({
  tone = 'plain',
  className = '',
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: Tone }) {
  return (
    <button
      type="button"
      {...props}
      className={`inline-flex h-10 items-center justify-center gap-2.5 rounded-md text-base font-medium whitespace-nowrap transition-[color,background-color,border-color,filter,opacity] disabled:pointer-events-none ${TONES[tone]} ${className}`}
    >
      {children}
    </button>
  );
}

/** A button that is only an icon; `label` says what it does. */
export function IconButton({
  label,
  className = '',
  children,
  ...props
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label'> & { label: string }) {
  return (
    <button
      type="button"
      title={label}
      {...props}
      aria-label={label}
      className={`inline-flex size-10 shrink-0 items-center justify-center rounded-md text-dim transition-colors hover:text-chalk disabled:pointer-events-none disabled:opacity-40 ${className}`}
    >
      {children}
    </button>
  );
}

/**
 * The camera's sign for "this one": a short upright line to the left of the words. Its parent is `relative` and keeps
 * room for it; it fades in where it stands and never moves.
 */
export function Mark({ on, className = 'left-0 h-[18px]' }: { on: boolean; className?: string }) {
  return (
    <span
      aria-hidden
      className={`absolute top-1/2 w-[2.5px] -translate-y-1/2 bg-accent transition-opacity ${on ? 'opacity-100' : 'opacity-0'} ${className}`}
    />
  );
}

/** Shows `children` for `id` and fades over when it changes; old and new share the place, so nothing jumps. */
export function Crossfade({
  id,
  className = '',
  children,
}: {
  id: string | number;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={`grid ${className}`}>
      <AnimatePresence initial={false}>
        <motion.div key={id} className="col-start-1 row-start-1 min-w-0" {...FADING}>
          {children}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

/** A modal sheet over the dimmed page. Escape closes it. */
export function Sheet({
  open,
  onClose,
  title,
  subtitle,
  children,
  width = 640,
  dismissable = true,
  footer,
  status,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  /** One quiet line under the title: what the sheet is about. */
  subtitle?: ReactNode;
  children: ReactNode;
  width?: number;
  dismissable?: boolean;
  /** Actions that stay in view while the content scrolls. */
  footer?: ReactNode;
  /** A note at the left of the footer, opposite the actions. */
  status?: ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && dismissable) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      previous?.focus();
    };
  }, [open, onClose, dismissable]);
  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-40 flex justify-center bg-black/75 px-6 pt-[52px]"
          {...FADING}
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && dismissable) onClose();
          }}
        >
          <div
            ref={panel}
            role="dialog"
            aria-modal="true"
            aria-label={title}
            tabIndex={-1}
            className="float flex max-h-[calc(100vh-80px)] max-w-full flex-col self-start overflow-hidden rounded-lg outline-none"
            style={{ width }}
          >
            <header className="flex flex-col gap-1 px-9 pt-8 pb-6">
              <h2 className="text-lg font-medium text-chalk">{title}</h2>
              {subtitle && <p className="text-base text-dim">{subtitle}</p>}
            </header>
            <div className="scroll-area flex-1 pr-[26px] pb-7 pl-9">{children}</div>
            {(Boolean(footer) || Boolean(status)) && (
              <footer className="flex items-center gap-2 px-9 pt-2 pb-8">
                <div className="mr-auto min-w-0 text-sm text-dim">{status}</div>
                {footer}
              </footer>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function Toasts() {
  const toasts = useUi((state) => state.toasts);
  const dismiss = useUi((state) => state.dismissToast);
  return (
    <div
      className="pointer-events-none fixed right-8 bottom-8 z-50 flex flex-col items-end gap-2"
      aria-live="polite"
    >
      <AnimatePresence>
        {toasts.map((toast) => (
          <motion.button
            type="button"
            key={toast.id}
            onClick={() => {
              dismiss(toast.id);
            }}
            className={`float pointer-events-auto max-w-[440px] rounded-md px-5 py-3.5 text-left text-base ${toast.tone === 'bad' ? 'text-warn' : 'text-chalk'}`}
            {...FADING}
          >
            {toast.text}
          </motion.button>
        ))}
      </AnimatePresence>
    </div>
  );
}

/** A part of a view under its own name; space alone sets it apart. */
export function Section({
  title,
  children,
  aside,
}: {
  title: string;
  children: ReactNode;
  aside?: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-5">
      <div className="flex items-baseline justify-between gap-6">
        <h3 className="text-lg font-medium text-chalk">{title}</h3>
        {aside}
      </div>
      {children}
    </section>
  );
}

/** A page with nothing to show yet: what is the matter, and what to do about it. */
export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-3 px-10 pt-8">
      <p className="text-lg font-medium text-chalk">{title}</p>
      {children && <div className="max-w-[52ch] text-md text-dim">{children}</div>}
    </div>
  );
}

export interface MenuItem {
  label: string;
  hint?: string;
  onSelect: () => void;
  disabled?: boolean;
}

/** A small drop-down for secondary actions. The trigger is a word, or an icon with `ariaLabel` for its name. */
export function Menu({
  label,
  items,
  align = 'right',
  ariaLabel,
}: {
  label: ReactNode;
  items: readonly MenuItem[];
  align?: 'left' | 'right';
  ariaLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent): void => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);
  const trigger = {
    'aria-haspopup': 'menu',
    'aria-expanded': open,
    onClick: () => {
      setOpen(!open);
    },
  } as const;
  return (
    <div ref={root} className="relative">
      {ariaLabel ? (
        <IconButton label={ariaLabel} {...trigger}>
          {label}
        </IconButton>
      ) : (
        <Button tone="quiet" {...trigger}>
          {label}
        </Button>
      )}
      <AnimatePresence>
        {open && (
          <motion.div
            role="menu"
            className={`float absolute top-[calc(100%+6px)] z-30 min-w-[270px] rounded-md py-2.5 ${align === 'right' ? 'right-0' : 'left-0'}`}
            {...FADING}
          >
            {items.map((item) => (
              <button
                key={item.label}
                type="button"
                role="menuitem"
                disabled={item.disabled}
                onClick={() => {
                  setOpen(false);
                  item.onSelect();
                }}
                className="group flex w-full flex-col items-start px-5 py-2.5 text-left text-base text-plain transition-colors outline-none hover:text-chalk focus-visible:text-chalk disabled:pointer-events-none disabled:opacity-40"
              >
                <span className="relative">
                  <HoverMark />
                  {item.label}
                </span>
                {item.hint && <span className="text-sm text-faint">{item.hint}</span>}
              </button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** The mark in a list that is only open for a moment: it stands at whatever the pointer or the keyboard is on. */
export function HoverMark() {
  return (
    <span
      aria-hidden
      className="absolute top-1/2 -left-[11px] h-[17px] w-[2.5px] -translate-y-1/2 bg-accent opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
    />
  );
}

/** A label above a control, for forms. */
export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: ReactNode }) {
  return (
    <label className="flex flex-col">
      <span className="text-sm text-dim">{label}</span>
      {children}
      {hint && <span className="pt-1.5 text-sm text-faint">{hint}</span>}
    </label>
  );
}

/** What a view is called and, in one line, what it is for. */
export function Heading({ title, line }: { title: ReactNode; line?: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <h1 className="truncate text-xl font-medium text-chalk">{title}</h1>
      {line && <p className="text-base text-dim">{line}</p>}
    </div>
  );
}

/**
 * The top of a view: its name on the left, its actions on the right. It moves the window, as the title bar
 * would; buttons in it stay clickable.
 */
export function Toolbar({
  title,
  line,
  children,
}: {
  title: ReactNode;
  line?: string;
  children?: ReactNode;
}) {
  return (
    <header className="drag relative shrink-0 px-10 pt-9 pb-6">
      <Heading title={title} line={line} />
      <div className="absolute top-9 right-7 flex items-center gap-1">{children}</div>
    </header>
  );
}

/** A link inside a sentence. */
export function TextLink(props: { onClick: () => void; children: ReactNode; 'aria-expanded'?: boolean }) {
  return (
    <button
      type="button"
      {...props}
      className="text-chalk underline decoration-line-strong underline-offset-4 transition-colors hover:decoration-accent"
    />
  );
}
