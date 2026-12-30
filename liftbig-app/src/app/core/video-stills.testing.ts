import { VideoStills } from './video-stills';

/** A phone that keeps a still per video, and can make one of anything */
export class FakeVideoStills implements VideoStills {
  available = true;
  private kept = new Set<string>();

  ids = () => [...this.kept];
  add = (id: string) => {
    this.kept.add(id);
    return `http://localhost/stills/${id}.jpg`;
  };
  make = jasmine.createSpy<VideoStills['make']>('make').and.callFake(async (id) => this.add(id));
  url = jasmine
    .createSpy<VideoStills['url']>('url')
    .and.callFake(async (id) => (this.kept.has(id) ? `http://localhost/stills/${id}.jpg` : null));
  remove = jasmine.createSpy<VideoStills['remove']>('remove').and.callFake(async (ids) => {
    ids.forEach((id) => this.kept.delete(id));
  });
}
