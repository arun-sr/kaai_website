/** Plain labelled inputs for admin forms (server-rendered; no client state needed). */

interface Base {
  label: string;
  name: string;
  hint?: string;
}

export function TextField({ label, name, hint, ...rest }: Base & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <div className="field">
      <label htmlFor={`f-${name}`}>{label}</label>
      <input id={`f-${name}`} name={name} {...rest} />
      {hint && <small className="field-hint">{hint}</small>}
    </div>
  );
}

export function TextArea({ label, name, hint, rows = 4, ...rest }: Base & React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <div className="field">
      <label htmlFor={`f-${name}`}>{label}</label>
      <textarea id={`f-${name}`} name={name} rows={rows} {...rest} />
      {hint && <small className="field-hint">{hint}</small>}
    </div>
  );
}

export function Select({
  label,
  name,
  hint,
  options,
  ...rest
}: Base & { options: { value: string; label: string }[] } & React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <div className="field">
      <label htmlFor={`f-${name}`}>{label}</label>
      <select id={`f-${name}`} name={name} {...rest}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      {hint && <small className="field-hint">{hint}</small>}
    </div>
  );
}

export function Checkbox({ label, name, hint, ...rest }: Base & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <div className="field checkbox">
      <label>
        <input type="checkbox" name={name} {...rest} /> {label}
      </label>
      {hint && <small className="field-hint">{hint}</small>}
    </div>
  );
}

export const rupeesValue = (paise: number | null | undefined) => (paise == null ? "" : (paise / 100).toFixed(paise % 100 === 0 ? 0 : 2));
