import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { environment } from '../../environments/environment';
import { VideosService } from './videos.service';

const API = `${environment.apiUrl}/videos`;

describe('VideosService', () => {
  let service: VideosService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    service = TestBed.inject(VideosService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('asks for the first page without a cursor, and for the next one with it', () => {
    service.list().subscribe();
    const first = http.expectOne((r) => r.url === API);
    expect(first.request.params.has('cursor')).toBeFalse();
    expect(Number(first.request.params.get('limit'))).toBeGreaterThan(0);

    service.list('abc_-1').subscribe();
    expect(http.expectOne((r) => r.url === API).request.params.get('cursor')).toBe('abc_-1');
  });

  it('asks for a new playback link every time', () => {
    const urls: string[] = [];
    for (const url of ['https://storage.test/a', 'https://storage.test/b']) {
      service.playback('v1').subscribe((link) => urls.push(link.url));
      http.expectOne(`${API}/v1/playback`).flush({ url, expiresAt: '2026-12-29T18:15:00.000Z' });
    }
    expect(urls).toEqual(['https://storage.test/a', 'https://storage.test/b']);
  });
});
