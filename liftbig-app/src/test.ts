// This file is required by karma.conf.js and loads recursively all the .spec and framework files

import 'zone.js/testing';
import { getTestBed } from '@angular/core/testing';
import {
  BrowserDynamicTestingModule,
  platformBrowserDynamicTesting
} from '@angular/platform-browser-dynamic/testing';

/** The part of webpack's `import.meta` used below; webpack replaces the call at build time */
interface WebpackImportMeta {
  webpackContext(directory: string, options: { recursive: boolean; regExp: RegExp }): unknown;
}

// First, initialize the Angular testing environment.
getTestBed().initTestEnvironment(
  BrowserDynamicTestingModule,
  platformBrowserDynamicTesting(),
);

// Put the code of every Ionic element in the test bundle. Ionic loads an element's
// code the first time one is rendered, with a script tag and a 120 s timeout. If
// that first time is inside fakeAsync, the timeout is a fake timer that fires when
// the spec ends, before the script arrives: "ChunkLoadError … (timeout: …)", then
// "Constructor for ion-… was not found". Which spec comes first depends on the
// random order. Bundled code needs no script; it still runs only when Ionic asks.
(import.meta as unknown as WebpackImportMeta).webpackContext('@ionic/core/dist/esm', {
  recursive: false,
  regExp: /\.js$/,
});

// Specs never open the new tab of a target="_blank" link. In headless Chrome
// that tab hides this page, which then gets no animation frames, so every
// later spec that waits on Ionic rendering or whenStable times out. The click
// itself still reaches the page's handlers.
document.addEventListener(
  'click',
  (event) => {
    if ((event.target as Element | null)?.closest?.('a[target="_blank"]')) event.preventDefault();
  },
  true,
);
