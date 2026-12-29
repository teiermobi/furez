import { useId, type KeyboardEvent } from 'react';
import { useStrings } from '../lib/language';
import { Mark } from './ui';

interface Option<T extends string> {
  value: T;
  label: string;
}

/**
 * One of a few: plain words in a row, the chosen one bright and with the mark, as the chosen row of the camera's menu.
 * Arrow keys move it.
 */
export function Choice<T extends string>({
  label,
  labelledBy,
  value,
  options,
  onChange,
  disabled,
  className = '',
}: {
  /** What is chosen, for a screen reader, when no visible label names it. */
  label?: string;
  labelledBy?: string;
  value: T;
  options: readonly Option<T>[];
  onChange: (value: T) => void;
  disabled?: boolean;
  className?: string;
}) {
  const move = (event: KeyboardEvent<HTMLDivElement>): void => {
    const index = options.findIndex((option) => option.value === value);
    const delta = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (delta === 0) return;
    event.preventDefault();
    const at = (index + delta + options.length) % options.length;
    const next = options[at];
    if (!next) return;
    onChange(next.value);
    event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')[at]?.focus();
  };
  return (
    <div
      role="radiogroup"
      aria-label={label}
      aria-labelledby={labelledBy}
      onKeyDown={move}
      className={`flex flex-wrap items-center gap-x-5 ${className}`}
    >
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={active}
            tabIndex={active ? 0 : -1}
            disabled={disabled}
            onClick={() => {
              onChange(option.value);
            }}
            className={`relative h-9 max-w-56 truncate pl-[11px] text-base transition-colors ${active ? 'text-chalk' : 'text-faint enabled:hover:text-plain'}`}
          >
            <Mark on={active} className="left-0 h-4" />
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

/** A choice with its name to the left, for the rows of the editor. */
export function ChoiceRow<T extends string>(props: {
  label: string;
  value: T;
  options: readonly Option<T>[];
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  const id = useId();
  const { label, ...choice } = props;
  return (
    <div
      className={`grid grid-cols-1 items-center gap-x-6 transition-opacity @min-[490px]:grid-cols-[11rem_minmax(0,1fr)] ${props.disabled ? 'opacity-45' : ''}`}
    >
      <span className="text-base text-plain" id={id}>
        {label}
      </span>
      <Choice {...choice} labelledBy={id} />
    </div>
  );
}

/** On or off, said in words as on the camera. */
export function Toggle({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  const { common } = useStrings();
  return (
    <Choice
      label={label}
      value={checked ? 'on' : 'off'}
      options={[
        { value: 'off', label: common.off },
        { value: 'on', label: common.on },
      ]}
      disabled={disabled}
      onChange={(value) => {
        onChange(value === 'on');
      }}
    />
  );
}
