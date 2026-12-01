import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Alert, Card, EmptyState, StatusBadge } from '@/components/ui';

describe('ui primitives', () => {
  it('renders a status badge with a readable label', () => {
    render(<StatusBadge status="partially_approved" />);
    expect(screen.getByText('Partially Approved')).toBeInTheDocument();
  });

  it('renders alerts with an accessible role', () => {
    render(<Alert title="Action failed">Try again later.</Alert>);
    expect(screen.getByRole('alert')).toHaveTextContent('Action failed');
    expect(screen.getByRole('alert')).toHaveTextContent('Try again later.');
  });

  it('renders a card and an empty state', () => {
    render(
      <Card>
        <p>Card content</p>
      </Card>,
    );
    expect(screen.getByText('Card content')).toBeInTheDocument();

    render(<EmptyState title="No claims" description="Nothing to review" />);
    expect(screen.getByText('No claims')).toBeInTheDocument();
    expect(screen.getByText('Nothing to review')).toBeInTheDocument();
  });
});
