import { PhoneUpload, StartError, UploadFailure, VideoUpload, VideoUploader } from './video-uploader';

/** A phone that uploads: its uploads go on, or end, whether or not an app listens */
export class FakeVideoUploader implements VideoUploader {
  available = true;
  visible = true;
  /** The next start is refused with this */
  refuseNext?: StartError;
  uploads = new Map<string, PhoneUpload>();
  private urls = new Map<string, string>();
  private listeners = new Set<(upload: PhoneUpload) => void>();

  onScreen = () => this.visible;
  allowNotifications = jasmine.createSpy('allowNotifications').and.resolveTo();
  start = jasmine.createSpy('start').and.callFake(async ({ id, url, file }: VideoUpload) => {
    const code = this.visible ? this.refuseNext : 'NOT_ON_SCREEN';
    this.refuseNext = undefined;
    if (code) throw { code };
    const now = this.uploads.get(id);
    if (now?.state === 'running' && now.file === file && this.urls.get(id) === url) return;
    this.urls.set(id, url);
    this.uploads.set(id, { id, file, state: 'running', sent: 0, total: 100 });
  });
  list = jasmine.createSpy('list').and.callFake(async () => [...this.uploads.values()]);
  cancel = jasmine.createSpy('cancel').and.callFake(async (id: string) => {
    this.uploads.delete(id);
  });
  forget = jasmine.createSpy('forget').and.callFake(async (id: string) => {
    this.uploads.delete(id);
  });
  onChange = async (listener: (upload: PhoneUpload) => void) => {
    this.listeners.add(listener);
    return { remove: async () => void this.listeners.delete(listener) };
  };

  /** Bytes of 100 that have arrived */
  progress(id: string, sent: number) {
    this.change(id, { state: 'running', sent, total: 100 });
  }

  /** The server confirmed the whole video */
  finish(id: string) {
    this.change(id, { state: 'done', sent: 100, total: 100 });
  }

  fail(id: string, failure: UploadFailure) {
    this.change(id, { state: 'failed', failure, sent: 0, total: 100 });
  }

  /** Nothing hears the phone any more, as when the app is killed */
  appKilled() {
    this.listeners.clear();
  }

  private change(id: string, changes: Omit<PhoneUpload, 'id' | 'file'>) {
    const upload = { id, file: this.uploads.get(id)?.file ?? '', ...changes };
    this.uploads.set(id, upload);
    this.listeners.forEach((listener) => listener(upload));
  }
}
