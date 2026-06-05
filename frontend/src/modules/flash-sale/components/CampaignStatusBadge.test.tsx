import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { CampaignStatusBadge } from './CampaignStatusBadge';
import type { FlashSaleCampaignStatus } from '../types/flash-sale.types';

describe('CampaignStatusBadge', () => {
    it('renders DRAFT label', () => {
        render(<CampaignStatusBadge status="DRAFT" />);
        expect(screen.getByText('Nháp')).toBeInTheDocument();
    });

    it('renders ACTIVE label', () => {
        render(<CampaignStatusBadge status="ACTIVE" />);
        expect(screen.getByText('On air')).toBeInTheDocument();
    });

    it('renders SCHEDULED label', () => {
        render(<CampaignStatusBadge status="SCHEDULED" />);
        expect(screen.getByText('Đã lên lịch')).toBeInTheDocument();
    });

    it('renders ENDED label', () => {
        render(<CampaignStatusBadge status="ENDED" />);
        expect(screen.getByText('Đã kết thúc')).toBeInTheDocument();
    });

    it('renders CANCELLED label', () => {
        render(<CampaignStatusBadge status="CANCELLED" />);
        expect(screen.getByText('Đã huỷ')).toBeInTheDocument();
    });

    it('renders PRE_WARMING label', () => {
        render(<CampaignStatusBadge status="PRE_WARMING" />);
        expect(screen.getByText('Đang khởi động')).toBeInTheDocument();
    });

    it('shows pulse dot only for ACTIVE status', () => {
        const { container: activeContainer } = render(<CampaignStatusBadge status="ACTIVE" />);
        // ACTIVE has a dot span with pulse-ember class
        expect(activeContainer.querySelector('.pulse-ember')).not.toBeNull();
    });

    it('does not show pulse dot for DRAFT status', () => {
        const { container } = render(<CampaignStatusBadge status="DRAFT" />);
        expect(container.querySelector('.pulse-ember')).toBeNull();
    });

    const allStatuses: FlashSaleCampaignStatus[] = [
        'DRAFT',
        'SCHEDULED',
        'PRE_WARMING',
        'ACTIVE',
        'ENDED',
        'CANCELLED',
    ];

    it.each(allStatuses)('renders without throwing for status %s', (status) => {
        expect(() => render(<CampaignStatusBadge status={status} />)).not.toThrow();
    });
});
