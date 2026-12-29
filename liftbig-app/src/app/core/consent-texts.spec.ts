import { CONSENT_TEXT_VERSIONS } from './agreements.service';
import { HEALTH_DATA_STATEMENT, OPTIONAL_CONSENT_TEXTS } from './consent-texts';

// Each wording and its version as docs/privacy/consent-texts.md has them: a
// stored consent is matched to the words the user saw by its version
describe('consent texts', () => {
  it('asks for the training data consent with the 2026-12-29 text, which names videos', () => {
    expect(CONSENT_TEXT_VERSIONS.health_data).toBe('2026-12-29');
    expect(HEALTH_DATA_STATEMENT).toBe(
      'I agree that LiftBig stores and uses my training data, such as workouts, lifts, notes and the videos I upload, ' +
        'to run the app and to show it to a coach I link to. This data can say something about my health.',
    );
  });

  it('offers video training with the 2026-12-29 text', () => {
    expect(CONSENT_TEXT_VERSIONS.video_training).toBe('2026-12-29');
    expect(OPTIONAL_CONSENT_TEXTS.video_training.text).toBe(
      "When you upload videos, LiftBig may use them, and what's measured from them, to train and improve " +
        'its lift analysis.',
    );
  });

  it('offers emails with the 2026-10-21 text', () => {
    expect(CONSENT_TEXT_VERSIONS.product_emails).toBe('2026-10-21');
    expect(OPTIONAL_CONSENT_TEXTS.product_emails.text).toBe('Occasional emails about LiftBig. Unsubscribe any time.');
  });
});
