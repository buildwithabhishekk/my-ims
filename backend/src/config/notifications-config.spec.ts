import { ConfigError, parseNotificationsConfig } from './env.js';

const valid = {
  RESEND_API_KEY: 're_test_key',
  NOTIFICATION_FROM_EMAIL: 'ims@example.com',
  NOTIFICATION_SEND_TIMEOUT_MS: '10000',
};

describe('parseNotificationsConfig', () => {
  it('reads every setting from the environment for the default resend provider', () => {
    expect(parseNotificationsConfig(valid)).toEqual({
      provider: 'resend',
      resendApiKey: 're_test_key',
      fromEmail: 'ims@example.com',
      sendTimeoutMs: 10000,
    });
  });

  it('allows noop mode without Resend credentials for load testing and local dry runs', () => {
    expect(parseNotificationsConfig({ EMAIL_PROVIDER: 'noop' })).toEqual({
      provider: 'noop',
    });
  });

  it('has no defaults: every missing variable is reported by name, never by value', () => {
    expect.assertions(3);
    try {
      parseNotificationsConfig({});
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigError);
      expect((error as ConfigError).variables.sort()).toEqual([
        'NOTIFICATION_FROM_EMAIL',
        'NOTIFICATION_SEND_TIMEOUT_MS',
        'RESEND_API_KEY',
      ]);
    }
    try {
      parseNotificationsConfig({ ...valid, NOTIFICATION_FROM_EMAIL: 'not-an-email' });
    } catch (error) {
      expect((error as Error).message).not.toContain('re_test_key');
    }
  });

  it('rejects a non-positive timeout', () => {
    expect(() => parseNotificationsConfig({ ...valid, NOTIFICATION_SEND_TIMEOUT_MS: '0' })).toThrow(
      ConfigError,
    );
  });
});
