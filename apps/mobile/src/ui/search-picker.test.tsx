import { fireEvent, render, screen } from '@testing-library/react-native';
import { useState } from 'react';
import type { Choice } from '@/lib/custody-api';
import { SearchPicker } from './SearchPicker';

/** Founder request 2026-12-04: an optional picker's clear button reads Remove (it read "None"). */
const FLOOR_1: Choice = { id: 'l-1', label: 'Floor 1', detail: 'HQ' };

function Picker({ clearable, onChange }: { clearable?: boolean; onChange?: jest.Mock }) {
  const [value, setValue] = useState<Choice | null>(FLOOR_1);
  return (
    <SearchPicker
      label="Physical destination (optional)"
      value={value}
      onChange={(v) => {
        onChange?.(v);
        setValue(v);
      }}
      search={async () => [FLOOR_1]}
      placeholder="Only if it differs from where the new holder is"
      clearable={clearable}
      icon="map-pin"
      testID="dest"
    />
  );
}

describe('SearchPicker > Remove', () => {
  it('an optional field: Remove next to Change, named after the value, never "None"', async () => {
    await render(<Picker clearable />);
    expect(screen.getByTestId('dest-value')).toHaveTextContent('Floor 1');
    expect(screen.getByTestId('dest-change')).toBeTruthy();
    const remove = screen.getByRole('button', { name: 'Remove Floor 1' });
    expect(remove).toBe(screen.getByTestId('dest-clear'));
    expect(screen.getByText('Remove')).toBeTruthy();
    expect(screen.queryByText('None')).toBeNull();
    expect(screen.queryByText('No model')).toBeNull();
  });

  it('Remove empties the field and shows its placeholder again', async () => {
    const onChange = jest.fn();
    await render(<Picker clearable onChange={onChange} />);
    await fireEvent.press(screen.getByTestId('dest-clear'));
    expect(onChange).toHaveBeenCalledWith(null);
    expect(screen.queryByTestId('dest-value')).toBeNull();
    expect(screen.getByTestId('dest-search').props.placeholder).toBe(
      'Only if it differs from where the new holder is',
    );
    expect(screen.getByTestId('dest-search').props.value).toBe('');
    // and a value can be chosen again
    await fireEvent.press(await screen.findByTestId('dest-option-l-1'));
    expect(screen.getByTestId('dest-value')).toHaveTextContent('Floor 1');
  });

  it('a required field has no Remove', async () => {
    await render(<Picker />);
    expect(screen.queryByTestId('dest-clear')).toBeNull();
    expect(screen.queryByText('Remove')).toBeNull();
  });
});
