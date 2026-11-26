import { useMemo, useState } from "react";

interface Props {
  value: string;
  suggestions: string[];
  onChange: (value: string) => void;
  className?: string;
}

export default function VesselCombobox({ value, suggestions, onChange, className = "" }: Props) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);

  const matches = useMemo(() => {
    const q = value.trim().toLowerCase();
    if (!q) return [];
    const starts = suggestions.filter((s) => s.toLowerCase().startsWith(q));
    const contains = suggestions.filter(
      (s) => !s.toLowerCase().startsWith(q) && s.toLowerCase().includes(q)
    );
    // Hide the list when the user has already typed the exact name
    return [...starts, ...contains].filter((s) => s.toLowerCase() !== q).slice(0, 8);
  }, [value, suggestions]);

  const showList = open && matches.length > 0;

  function choose(name: string) {
    onChange(name);
    setOpen(false);
    setActive(-1);
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown" && showList) {
      e.preventDefault();
      setActive((i) => Math.min(i + 1, matches.length - 1));
    } else if (e.key === "ArrowUp" && showList) {
      e.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter" && showList && active >= 0) {
      // Pick the highlighted name; the page's Enter handler then moves to the next field
      choose(matches[active]);
    } else if (e.key === "Escape") {
      setOpen(false);
      setActive(-1);
    }
  }

  return (
    <div className="relative">
      <input
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
          setActive(-1);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => {
          setOpen(false);
          setActive(-1);
        }}
        onKeyDown={handleKeyDown}
        autoComplete="off"
        className={`w-full bg-transparent px-2 py-2 outline-none ${className}`}
      />
      {showList && (
        <ul className="absolute left-0 right-0 top-full z-30 mt-0.5 max-h-56 overflow-auto rounded-md border border-black/10 bg-white py-1 text-sm shadow-lg">
          {matches.map((name, i) => (
            <li
              key={name}
              // onMouseDown (not onClick) so the input doesn't lose focus before the click registers
              onMouseDown={(e) => {
                e.preventDefault();
                choose(name);
              }}
              onMouseEnter={() => setActive(i)}
              className={`cursor-pointer px-3 py-1.5 ${i === active ? "bg-gold/20" : "hover:bg-gold/10"}`}
            >
              {name}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}