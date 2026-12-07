import * as ToggleGroup from '@radix-ui/react-toggle-group';

export default function ChoiceGroup({ label, items, value, onChange, className = '' }) {
  return (
    <ToggleGroup.Root type="single" className={`choices ${className}`} aria-label={label} value={value} onValueChange={next => next && onChange(next)}>
      {items.map(([id, name]) => <ToggleGroup.Item className="choice" key={id} value={id}>{name}</ToggleGroup.Item>)}
    </ToggleGroup.Root>
  );
}
