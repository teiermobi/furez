import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { SlotTarget } from '../../shared/api';
import { useStrings } from '../lib/language';
import { FADING } from '../lib/motion';
import { useCamera } from '../lib/queries';
import { CUSTOM_SLOTS, FS_SLOTS, slotTitle, useSlotContents } from '../lib/slots';
import { nameOf } from '../lib/places';
import { useUi } from '../lib/store';
import { Button, HoverMark, TextLink } from './ui';
import { MenuPath } from './UsbModeGuide';

/** "Send to camera": every slot with what it holds now, so it is clear what a click would replace. */
export function SlotPicker({ onPick, disabled }: { onPick: (slot: SlotTarget) => void; disabled?: boolean }) {
  const t = useStrings();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const camera = useCamera();
  const go = useUi((state) => state.go);
  const view = camera.data ?? undefined;
  const ready = view?.usbModeOk === true;
  const { contents } = useSlotContents(open ? view : undefined);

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

  const usable = (slot: SlotTarget): boolean =>
    view?.usbModeOk === true && (slot.startsWith('FS') ? view.fsSlots.ok : view.customSlots.ok);

  const row = (slot: SlotTarget) => {
    const content = contents.get(slot);
    return (
      <button
        key={slot}
        type="button"
        disabled={!usable(slot)}
        onClick={() => {
          setOpen(false);
          onPick(slot);
        }}
        className="group flex h-9 w-full items-center gap-6 text-left outline-none disabled:pointer-events-none disabled:opacity-40"
      >
        <span className="relative text-base font-medium text-plain transition-colors group-hover:text-chalk group-focus-visible:text-chalk">
          <HoverMark />
          {slot}
        </span>
        <span className="ml-auto min-w-0 truncate text-base text-dim transition-colors group-hover:text-accent group-focus-visible:text-accent">
          {content ? slotTitle(content, t) : ready ? '…' : ''}
        </span>
      </button>
    );
  };

  return (
    <div ref={root} className="relative">
      <Button
        tone="primary"
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={t.slots.pick}
        onClick={() => {
          setOpen(!open);
        }}
      >
        <span className="min-[1240px]:hidden">{t.common.transfer}</span>
        <span className="hidden min-[1240px]:inline">{t.slots.pick}</span>
      </Button>
      <AnimatePresence>
        {open && (
          <motion.div
            role="dialog"
            aria-label={t.slots.pickLabel}
            className="float scroll-area absolute top-[calc(100%+6px)] right-0 z-30 flex max-h-[calc(100vh-108px)] w-[380px] flex-col gap-4 rounded-md py-5 pr-3.5 pl-6"
            {...FADING}
          >
            {!ready && (
              <div className="flex flex-col gap-2 text-base text-dim">
                <span className="text-chalk">
                  {!view ? t.slots.noCamera : view.cardReader ? t.slots.cardReader : t.slots.wrongMode}
                </span>
                {view ? (
                  <>
                    <span>{t.slots.switchMode}</span>
                    <MenuPath target="settings" />
                  </>
                ) : (
                  <span>{t.slots.plugIn}</span>
                )}
                <span>
                  <TextLink
                    onClick={() => {
                      setOpen(false);
                      go('camera');
                    }}
                  >
                    {t.slots.goTo(nameOf('camera', t))}
                  </TextLink>
                </span>
              </div>
            )}
            {ready && (
              <>
                <div>
                  <h3 className="pb-1 text-sm text-faint">{t.slots.dial}</h3>
                  {FS_SLOTS.map(row)}
                </div>
                <div>
                  <h3 className="pb-1 text-sm text-faint">{t.slots.custom}</h3>
                  {CUSTOM_SLOTS.map(row)}
                </div>
              </>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
