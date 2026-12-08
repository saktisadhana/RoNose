import * as ToggleGroup from '@radix-ui/react-toggle-group';
import { useLayoutEffect, useRef } from 'react';
import { Release } from './Release.jsx';

// Icons are the exported Figma assets, drawn as masks so they follow the theme color.
const urls = import.meta.glob('./assets/rn/*.svg', { eager: true, query: '?url', import: 'default' });
// Share of the 20 px box each asset fills in the design (insets of the Figma icon frames).
const fill = { sampel: 90, unduh: 90, pengaturan: 90, 'muat-ulang': 90, grafik: 72.5, 'grafik-judul': 71, logo: 73, 'logo-gelap': 73, 'logo-nav': 81 };

export function Icon({ name, size = 20, className = '' }) {
  return <span aria-hidden="true" className={`rn-icon ${className}`.trim()}
    style={{ '--icon': `url("${urls[`./assets/rn/${name}.svg`]}")`, '--size': `${size}px`, '--fill': `${fill[name] ?? 100}%` }} />;
}

export function CardHead({ icon = 'sampel', title, id, trailing, as: Tag = 'h2', expanded, onToggle, className = '' }) {
  const label = <span className="rn-card-head-id"><Icon name={icon} /><Tag id={id} className="rn-card-title">{title}</Tag></span>;
  if (onToggle) {
    return <button type="button" className={`rn-card-head rn-card-toggle ${className}`.trim()} aria-expanded={expanded} onClick={onToggle}>
      {label}<Icon name="chevron" className="rn-chevron" />
    </button>;
  }
  return <div className={`rn-card-head ${className}`.trim()}>{label}{trailing}</div>;
}

// The ink indicator glides to the chosen pill; motion.css animates it, so it simply jumps when motion is off.
function useGlide(value, count) {
  const root = useRef(null);
  useLayoutEffect(() => {
    const element = root.current;
    const place = () => {
      const on = element.querySelector('[data-state="on"]');
      element.style.setProperty('--glide-x', `${on?.offsetLeft ?? 0}px`);
      element.style.setProperty('--glide-w', `${on?.offsetWidth ?? 0}px`);
      element.toggleAttribute('data-glide', Boolean(on?.offsetWidth));
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(element);
    return () => observer.disconnect();
  }, [value, count]);
  return root;
}

export function Pills({ label, items, value, onChange, tone, className = '', disabled = [] }) {
  const root = useGlide(value, items.length);
  return (
    <ToggleGroup.Root ref={root} type="single" className={`rn-pills ${className}`.trim()} data-tone={tone} aria-label={label} value={value} onValueChange={next => next && onChange(next)}>
      {items.map(([id, name]) => <ToggleGroup.Item className="rn-pill" key={id} value={id} disabled={disabled.includes(id)}>{name}</ToggleGroup.Item>)}
    </ToggleGroup.Root>
  );
}

export function IconButton({ icon, label, onClick, href, download, disabled, tone, size = 20 }) {
  const content = <><Icon name={icon} size={size} /><span className="visually-hidden">{label}</span></>;
  if (href && !disabled) return <a className="rn-icon-button" data-tone={tone} href={href} download={download} title={label}>{content}</a>;
  return <button type="button" className="rn-icon-button" data-tone={tone} onClick={onClick} disabled={disabled} title={label}>{content}</button>;
}

export function Notice({ tone = 'info', icon, children, action, role, id, className = '' }) {
  const glyph = icon ?? (tone === 'ok' ? 'segar' : tone === 'warn' ? 'waspada' : 'info');
  return <div className={`rn-notice ${className}`.trim()} data-tone={tone} role={role} id={id}><Icon name={glyph} /><p>{children}</p>{action}</div>;
}

export function PhaseChip({ phase, link, label, blynk }) {
  const tone = link !== 'open' ? 'quiet' : phase === 'GALAT_ADC' ? 'danger' : phase || blynk ? 'ink' : 'quiet';
  return <span className="rn-phase-chip" data-tone={tone} data-link={link}><span aria-hidden="true" />{label}</span>;
}

export function Navigation({ actions }) {
  return (
    <header className="rn-nav">
      <div className="rn-brand"><Icon name="logo-nav" size={24} /><span className="rn-brand-rule" aria-hidden="true" /><span>RoNose</span></div>
      {actions && <nav aria-label="Aksi" className="rn-nav-actions">{actions}</nav>}
    </header>
  );
}

export function Footer() {
  return <footer className="rn-footer"><Release /><b>RoNose · Prototipe e-nose</b><p>ADC dan mV bukan konsentrasi gas. Klasifikasi bukan penilaian keamanan pangan.</p></footer>;
}
