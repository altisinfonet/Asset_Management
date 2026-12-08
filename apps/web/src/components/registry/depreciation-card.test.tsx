import { screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { assetsApi } from '@/lib/registry/api';
import { MOCK_ACCOUNTS } from '@/mocks/fixtures';
import { mutateRegistry, registry } from '@/mocks/registry-state';
import { expectNoA11yViolations } from '@/test/axe';
import { resetRouter } from '@/test/navigation';
import { renderApp, seedSession } from '@/test/render';
import { DepreciationCard } from './depreciation-card';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

/** An asset with a cost and a purchase date whose model has a default period. */
function depreciating() {
  const data = registry();
  return data.assets.find((a) => {
    const model = data.models.find((m) => m.id === a.model_id);
    return a.purchase_cost && a.purchase_date && model?.default_depreciation_months;
  })!;
}

describe('DepreciationCard (M5-RPT-04)', () => {
  beforeEach(() => {
    resetRouter();
    seedSession(MOCK_ACCOUNTS.owner);
  });

  it("shows today's book value, the period from the model and the straight-line facts", async () => {
    const asset = depreciating();
    const expected = await assetsApi.depreciation(asset.id);
    const { container } = renderApp(<DepreciationCard assetId={asset.id} />);
    const value = await screen.findByTestId('depreciation-value');
    expect(value.textContent).toMatch(/\$/);
    expect(screen.getByRole('heading', { name: 'Book value' })).toBeVisible();
    expect(screen.getByText(`${expected.months} months`)).toBeVisible();
    expect(screen.getByText('(from the model)')).toBeVisible();
    await expectNoA11yViolations(container);
  });

  it('uses the period set on the asset, and says so when none applies', async () => {
    const asset = depreciating();
    mutateRegistry((data) => {
      const a = data.assets.find((x) => x.id === asset.id)!;
      a.depreciation_months = 12;
    });
    const view = renderApp(<DepreciationCard assetId={asset.id} />);
    expect(await screen.findByText('12 months')).toBeVisible();
    expect(screen.getByText('(set on this asset)')).toBeVisible();
    view.unmount();

    const none = registry().assets.find((a) => {
      const model = registry().models.find((m) => m.id === a.model_id);
      return !a.depreciation_months && !model?.default_depreciation_months;
    });
    if (none) {
      renderApp(<DepreciationCard assetId={none.id} />);
      expect(await screen.findByTestId('depreciation-none')).toHaveTextContent(
        'No depreciation period set.',
      );
    }
  });
});
