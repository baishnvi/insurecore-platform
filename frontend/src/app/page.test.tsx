import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import HomePage from '@/app/page';

describe('home page', () => {
  it('presents the platform value proposition and synthetic-data disclosure', () => {
    render(<HomePage />);

    expect(
      screen.getByRole('heading', { level: 1, name: /insurance operations/i }),
    ).toBeInTheDocument();
    expect(screen.getAllByText(/synthetic data only/i).length).toBeGreaterThan(0);
    expect(screen.getByRole('heading', { name: /claims control tower/i })).toBeInTheDocument();
  });

  it('lists all six product modules and roles', () => {
    render(<HomePage />);

    for (const title of [
      'Quote & underwriting',
      'Policy lifecycle',
      'Claims & evidence',
      'Assessment & appeals',
      'Settlement & payout',
      'Audit & analytics',
    ]) {
      expect(screen.getByRole('heading', { name: title })).toBeInTheDocument();
    }

    expect(screen.getByText('Policyholder')).toBeInTheDocument();
    expect(screen.getByText('Claims officer')).toBeInTheDocument();
    expect(screen.getByText('Finance officer')).toBeInTheDocument();
  });

  it('links the primary calls to action to the roadmap and modules', () => {
    render(<HomePage />);

    expect(screen.getByRole('link', { name: 'Start a quote' })).toHaveAttribute('href', '#modules');
    expect(screen.getByRole('link', { name: 'View delivery roadmap' })).toHaveAttribute(
      'href',
      '#roadmap',
    );
  });
});
