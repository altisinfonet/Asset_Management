import { describe, expect, it } from 'vitest';
import { isNotificationType } from '../types.js';
import {
  CHANNEL_ALERT_TYPES,
  CHANNEL_APPS,
  IMMEDIATE_CHANNEL_TYPES,
  channelLinkContext,
  isChannelAlertType,
  linkHint,
} from './catalogue.js';

describe('the Slack and Microsoft Teams catalogue (ED-108)', () => {
  it('two apps and exactly the eight team alerts, all of them notification types', () => {
    expect(CHANNEL_APPS).toEqual(['slack', 'teams']);
    expect(CHANNEL_ALERT_TYPES).toEqual([
      'loan.overdue',
      'consumable.low_stock',
      'accessory.low_stock',
      'asset_model.low_stock',
      'license.expiring',
      'asset.warranty_expiring',
      'attachment.infected',
      'webhook_endpoint.paused',
    ]);
    for (const type of CHANNEL_ALERT_TYPES) {
      expect(isNotificationType(type), type).toBe(true);
      expect(isChannelAlertType(type), type).toBe(true);
    }
    expect(isChannelAlertType('asset.checked_out')).toBe(false);
  });

  it('three alerts post at once; the other five wait for the morning summary', () => {
    expect([...IMMEDIATE_CHANNEL_TYPES].sort()).toEqual([
      'attachment.infected',
      'loan.overdue',
      'webhook_endpoint.paused',
    ]);
  });

  it('a link is bound to its organisation and channel, and shown as its last 4 characters', () => {
    expect(channelLinkContext('t1', 'c1')).toBe('notification-channel-link:t1:c1');
    expect(linkHint('https://hooks.slack.com/services/T0/B0/abcdWXYZ')).toBe('…WXYZ');
  });
});
