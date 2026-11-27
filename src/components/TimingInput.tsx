import { useState } from 'react';

import { dayNumber, isoOf } from '../../shared/dates.ts';
import { parseTiming } from '../../shared/parseTiming.ts';
import { dayTiming, describeWindow, durationLabel, rangeTiming, somedayTiming, whenLabel } from '../../shared/timing.ts';
import type { Timing } from '../../shared/types.ts';

interface Props {
  value: Timing;
  today: string;
  onChange: (timing: Timing) => void;
  /** An "ongoing" item: show Starts / Ends pickers, and require a start and an end. */
  duration?: boolean;
}

/**
 * A free-text "when" field: type "spring 2027" or "Mar 17" and it shows how it
 * was understood, live. For an ongoing item, "from Sep to Dec" works too, and
 * Starts / Ends pickers sit underneath. A date picker handles exact days.
 */
export function TimingInput({ value, today, onChange, duration = false }: Props) {
  const [text, setText] = useState(value.precision === 'someday' ? '' : value.label || whenLabel(value));
  const [unreadable, setUnreadable] = useState(false);

  const edit = (next: string) => {
    setText(next);
    if (!next.trim()) {
      setUnreadable(false);
      onChange(somedayTiming());
      return;
    }
    const parsed = parseTiming(next, today);
    setUnreadable(!parsed);
    if (parsed) onChange(parsed);
  };

  const hasWindow = value.start !== null && value.end !== null && value.precision !== 'someday';
  const exact = value.start && value.start === value.end ? value.start : '';

  /** Sets a span from the two pickers; an end before the start is pulled up to match it. */
  const setSpan = (start: string, end: string) => {
    if (!start && !end) return;
    const s = start || end;
    const e = end && end >= s ? end : s;
    const timing = rangeTiming(dayNumber(s), dayNumber(e), s === e ? s : `${s} to ${e}`);
    setText(durationLabel(timing));
    setUnreadable(false);
    onChange(timing);
  };

  return (
    <div className="timing-input">
      <div className="timing-row">
        <input
          type="text"
          value={text}
          onChange={(e) => edit(e.target.value)}
          placeholder={duration
            ? 'e.g. "Sep to Dec", "spring to fall 2027", "Sep 5 – Dec 12"'
            : 'e.g. "spring 2027", "Mar 17", "Q3 2027", or blank for someday'}
          aria-invalid={unreadable}
          aria-label="When"
        />
        {!duration && (
          <input
            type="date"
            aria-label="Pick an exact date"
            value={exact}
            onChange={(e) => {
              if (!e.target.value) return;
              const t = dayTiming(dayNumber(e.target.value), e.target.value, value.time);
              setText(e.target.value);
              setUnreadable(false);
              onChange(t);
            }}
          />
        )}
      </div>

      {duration && (
        <div className="timing-row span-pickers">
          <label>
            Starts
            <input type="date" value={hasWindow ? value.start! : ''} onChange={(e) => setSpan(e.target.value, hasWindow ? value.end! : '')} />
          </label>
          <label>
            Ends
            <input type="date" value={hasWindow ? value.end! : ''} min={hasWindow ? value.start! : undefined} onChange={(e) => setSpan(hasWindow ? value.start! : '', e.target.value)} />
          </label>
        </div>
      )}

      <p className={unreadable || (duration && !hasWindow) ? 'timing-hint bad' : 'timing-hint'}>
        {unreadable
          ? "Couldn't read that as a date. Try “March 17 2027”, “spring 2027” or “Q3 2027”."
          : value.precision === 'someday'
            ? duration ? 'Set a start and an end: ongoing items span a stretch of time.' : 'No date: sits in “Someday”.'
            : duration && value.start === value.end
              ? `${describeWindow(value)} · a single day. Pick an end date to make it a stretch of time.`
              : `${value.precision[0].toUpperCase()}${value.precision.slice(1)} · ${describeWindow(value)}`}
      </p>
      {value.start && value.precision !== 'someday' && value.start < today && (value.end ?? '') < today && (
        <p className="timing-hint bad">That window is already in the past ({isoOf(dayNumber(value.end ?? value.start))}).</p>
      )}
    </div>
  );
}
