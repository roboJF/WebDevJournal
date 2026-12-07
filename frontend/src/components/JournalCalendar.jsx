// AI source: OpenAI Codex, prompted by Mario Scotto.
// Generated contribution: Month, week and day views and daily writing totals.
// Request context: Calendar with a default list view and monthly, weekly and daily views.
// Implementation prompt: "Can you create the calendar feature for me please?"
import { useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { formatEntryDate, previewEntryContent } from '../utils/entries.js';

const views = ['Month', 'Week', 'Day'];
const emptyDay = { entries: [], words: 0, characters: 0 };
const wordSegmenter =
  typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter(undefined, { granularity: 'word' })
    : null;
const monthLabel = new Intl.DateTimeFormat(undefined, {
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});
const weekdayLabel = new Intl.DateTimeFormat(undefined, {
  weekday: 'short',
  timeZone: 'UTC',
});
const weekLabel = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeZone: 'UTC',
});
const numberLabel = new Intl.NumberFormat();

// Journal dates are calendar days. UTC arithmetic keeps them stable across DST.
function shiftDate(date, days) {
  const shifted = new Date(date);
  shifted.setUTCDate(shifted.getUTCDate() + days);
  return shifted;
}

function dateKey(date) {
  return date.toISOString().split('T')[0];
}

function localToday() {
  const now = new Date();
  const date = new Date(0);
  date.setUTCFullYear(now.getFullYear(), now.getMonth(), now.getDate());
  return date;
}

function groupEntries(entries) {
  const days = new Map();
  for (const entry of entries) {
    const day = days.get(entry.date) ?? { entries: [], words: 0, characters: 0 };
    days.set(entry.date, day);
    day.entries.push(entry);
    if (entry.protection) continue;
    if (wordSegmenter) {
      for (const segment of wordSegmenter.segment(entry.content)) {
        if (segment.isWordLike) day.words++;
      }
    } else {
      day.words += (entry.content.match(/[\p{L}\p{N}]+/gu) ?? []).length;
    }
    day.characters += Array.from(entry.content).length;
  }
  return days;
}

function writingTotals(day) {
  return `${numberLabel.format(day.words)} ${day.words === 1 ? 'word' : 'words'} · ${numberLabel.format(day.characters)} ${day.characters === 1 ? 'character' : 'characters'}`;
}

function CalendarEntries({ entries, showPreview = false }) {
  if (!entries.length) return <p className="muted">No entries</p>;
  return (
    <ul className="calendar-entries">
      {entries.map((entry) => (
        <li key={entry.id}>
          <Link
            to={`/entries/${entry.id}`}
            className={showPreview ? 'journal-entry entry-preview' : undefined}
          >
            {showPreview ? (
              <>
                <h3>{entry.title}</h3>
                {entry.protection ? (
                  <p className="muted">Private entry</p>
                ) : (
                  <p className="entry-excerpt">{previewEntryContent(entry.content)}</p>
                )}
              </>
            ) : (
              entry.title
            )}
          </Link>
        </li>
      ))}
    </ul>
  );
}

export default function JournalCalendar({ entries }) {
  const [view, setView] = useState('Month');
  const [selected, setSelected] = useState(localToday);
  const dayViewButton = useRef(null);
  const days = useMemo(() => groupEntries(entries), [entries]);
  const todayKey = dateKey(localToday());
  const selectedKey = dateKey(selected);
  const firstOfMonth = shiftDate(selected, 1 - selected.getUTCDate());
  const firstOfWeek = shiftDate(selected, -selected.getUTCDay());
  const monthStart = shiftDate(firstOfMonth, -firstOfMonth.getUTCDay());
  const nextMonth = new Date(firstOfMonth);
  nextMonth.setUTCMonth(nextMonth.getUTCMonth() + 1);
  const lastOfMonth = shiftDate(nextMonth, -1);
  const monthCells = Math.ceil((firstOfMonth.getUTCDay() + lastOfMonth.getUTCDate()) / 7) * 7;
  const title =
    view === 'Month'
      ? monthLabel.format(selected)
      : view === 'Week'
        ? weekLabel.formatRange(firstOfWeek, shiftDate(firstOfWeek, 6))
        : formatEntryDate(selectedKey);

  function move(direction) {
    setSelected((date) => {
      if (view === 'Month') {
        const first = shiftDate(date, 1 - date.getUTCDate());
        first.setUTCMonth(first.getUTCMonth() + direction);
        const after = new Date(first);
        after.setUTCMonth(after.getUTCMonth() + 1);
        const last = shiftDate(after, -1).getUTCDate();
        return shiftDate(first, Math.min(date.getUTCDate(), last) - 1);
      }
      return shiftDate(date, direction * (view === 'Week' ? 7 : 1));
    });
  }

  function openDay(date) {
    setSelected(date);
    setView('Day');
    dayViewButton.current?.focus();
  }

  const selectedDay = days.get(selectedKey) ?? emptyDay;

  return (
    <div className="journal-calendar">
      <div className="calendar-toolbar">
        <div className="calendar-controls" role="group" aria-label="Calendar navigation">
          <button
            type="button"
            aria-label={`Previous ${view.toLowerCase()}`}
            onClick={() => move(-1)}
          >
            ‹
          </button>
          <button type="button" onClick={() => setSelected(localToday())}>
            Today
          </button>
          <button type="button" aria-label={`Next ${view.toLowerCase()}`} onClick={() => move(1)}>
            ›
          </button>
        </div>
        <h3 aria-live="polite">{title}</h3>
        <div className="calendar-controls" role="group" aria-label="Calendar display">
          {views.map((option) => (
            <button
              key={option}
              type="button"
              ref={option === 'Day' ? dayViewButton : undefined}
              aria-pressed={view === option}
              onClick={() => setView(option)}
            >
              {option}
            </button>
          ))}
        </div>
      </div>

      {view === 'Month' && (
        <div className="calendar-month">
          {Array.from({ length: 7 }, (_, index) => (
            <div className="calendar-weekday" key={index}>
              {weekdayLabel.format(shiftDate(monthStart, index))}
            </div>
          ))}
          {Array.from({ length: monthCells }, (_, index) => {
            const date = shiftDate(monthStart, index);
            const key = dateKey(date);
            const day = days.get(key);
            return (
              <button
                key={key}
                type="button"
                className="calendar-date"
                data-outside={date.getUTCMonth() !== selected.getUTCMonth()}
                data-selected={key === selectedKey}
                aria-current={key === todayKey ? 'date' : undefined}
                aria-label={`${formatEntryDate(key)}, ${day ? `${day.entries.length} ${day.entries.length === 1 ? 'entry' : 'entries'}, ${writingTotals(day)}` : 'no entries'}`}
                onClick={() => openDay(date)}
              >
                <span>{date.getUTCDate()}</span>
                {day && (
                  <>
                    <strong>
                      {day.entries.length}{' '}
                      <span className="calendar-entry-label">
                        {day.entries.length === 1 ? 'entry' : 'entries'}
                      </span>
                    </strong>
                    <small>{writingTotals(day)}</small>
                  </>
                )}
              </button>
            );
          })}
        </div>
      )}

      {view === 'Week' && (
        <div className="calendar-week">
          {Array.from({ length: 7 }, (_, index) => {
            const date = shiftDate(firstOfWeek, index);
            const key = dateKey(date);
            const day = days.get(key) ?? emptyDay;
            return (
              <div className="calendar-week-day" key={key}>
                <button
                  type="button"
                  aria-label={formatEntryDate(key)}
                  aria-current={key === todayKey ? 'date' : undefined}
                  onClick={() => openDay(date)}
                >
                  {weekdayLabel.format(date)} {date.getUTCDate()}
                </button>
                <p className="muted">{writingTotals(day)}</p>
                <CalendarEntries entries={day.entries} />
              </div>
            );
          })}
        </div>
      )}

      {view === 'Day' && (
        <div className="calendar-day">
          <p className="muted">{writingTotals(selectedDay)}</p>
          <CalendarEntries entries={selectedDay.entries} showPreview />
        </div>
      )}
    </div>
  );
}
