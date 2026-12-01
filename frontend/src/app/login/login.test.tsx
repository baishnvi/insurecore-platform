import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import LoginPage from '@/app/login/page';

const replace = vi.fn();
const login = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace, push: vi.fn() }),
}));

vi.mock('@/lib/auth', () => ({
  useAuth: () => ({
    status: 'anonymous',
    user: null,
    token: null,
    login,
    register: vi.fn(),
    logout: vi.fn(),
    reloadUser: vi.fn(),
    hasRole: () => false,
  }),
}));

describe('login page', () => {
  beforeEach(() => {
    replace.mockReset();
    login.mockReset();
    login.mockResolvedValue({ id: 'u1', email: 'customer@insurecore.test', roles: ['policyholder'] });
  });

  it('submits credentials through the auth provider and redirects', async () => {
    render(<LoginPage />);

    expect(screen.getByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    await waitFor(() => {
      expect(login).toHaveBeenCalledWith(
        'customer@insurecore.test',
        'InsureCore!2026',
      );
    });
    expect(replace).toHaveBeenCalledWith('/dashboard');
  });

  it('lets a reviewer pick a different demo identity', async () => {
    render(<LoginPage />);

    await userEvent.click(
      screen.getByRole('button', { name: /finance@insurecore\.test/i }),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    await waitFor(() => {
      expect(login).toHaveBeenCalledWith('finance@insurecore.test', 'InsureCore!2026');
    });
  });
});
