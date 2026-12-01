import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PhaseRoadmap } from '@/components/phase-roadmap';

describe('phase roadmap', () => {
  it('renders twelve phases with phase 1 in progress', () => {
    render(<PhaseRoadmap />);

    const phases = screen.getAllByRole('listitem');
    expect(phases).toHaveLength(12);
    expect(phases[0]).toHaveAttribute('data-status', 'in_progress');
    expect(screen.getAllByText('In progress')).toHaveLength(1);
    expect(screen.getByText('Repo scaffold, tooling, diagrams')).toBeInTheDocument();
  });
});
