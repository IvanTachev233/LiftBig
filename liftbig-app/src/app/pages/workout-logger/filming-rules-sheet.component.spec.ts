import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ModalController } from '@ionic/angular';
import { FeatureFlagsService } from '../../core/feature-flags.service';
import { BottomSheetComponent } from '../../shared/ui/bottom-sheet.component';
import { FilmingRulesSheetComponent } from './filming-rules-sheet.component';

describe('FilmingRulesSheetComponent', () => {
  let fixture: ComponentFixture<FilmingRulesSheetComponent>;
  let modals: jasmine.SpyObj<ModalController>;
  const vision = signal(false);

  beforeEach(() => {
    modals = jasmine.createSpyObj<ModalController>('ModalController', ['dismiss']);
    modals.dismiss.and.resolveTo(true);
    vision.set(false);
    TestBed.configureTestingModule({
      imports: [FilmingRulesSheetComponent],
      providers: [{ provide: FeatureFlagsService, useValue: { vision } }],
    });
    // IonicModule gives the sheet layout its own ModalController
    for (const component of [FilmingRulesSheetComponent, BottomSheetComponent]) {
      TestBed.overrideComponent(component, {
        add: { providers: [{ provide: ModalController, useValue: modals }] },
      });
    }
    fixture = TestBed.createComponent(FilmingRulesSheetComponent);
    fixture.detectChanges();
  });

  it('lists the filming rules of the Terms', () => {
    const rules = Array.from<HTMLElement>(fixture.nativeElement.querySelectorAll('li')).map((r) => r.textContent!.trim());
    expect(rules.length).toBe(3);
    expect(rules[0]).toContain('agreed to be filmed');
    expect(rules[1]).toContain('under 18');
    expect(rules[2]).toContain("gym's rules");
  });

  it('says that videos are only on this phone', () => {
    expect(fixture.nativeElement.textContent).toContain('Videos stay on this phone');
    expect(fixture.nativeElement.textContent).not.toContain('for now');
  });

  it('says to a user who can upload that a video leaves the phone only when they upload it', () => {
    expect(fixture.nativeElement.textContent).not.toContain('unless you upload it');
    vision.set(true);
    fixture.detectChanges();
    const text = fixture.nativeElement.textContent.replace(/\s+/g, ' ');
    expect(text).toContain('A video stays on this phone unless you upload it');
    expect(text).toContain('Once it is uploaded, it is removed from this phone');
  });

  it("says that videos aren't analysed yet, and which lifts will be, only to a user who can upload", () => {
    expect(fixture.nativeElement.textContent).not.toContain('analysed');
    vision.set(true);
    fixture.detectChanges();
    const text = fixture.nativeElement.textContent.replace(/\s+/g, ' ');
    expect(text).toContain("Videos aren't analysed yet");
    expect(text).toContain("you'll be able to have barbell squats analysed");
  });

  it('says to a user who can choose a video from the phone that the rules go for it too', () => {
    expect(fixture.nativeElement.textContent).not.toContain('choose from your phone');
    vision.set(true);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('The same rules go for a video you choose from your phone');
  });

  it('confirms with its button and cancels with the ✕', () => {
    (fixture.nativeElement.querySelector('ion-button.btn-primary') as HTMLElement).click();
    expect(modals.dismiss.calls.mostRecent().args[1]).toBe('confirm');
    (fixture.nativeElement.querySelector('.sheet-close') as HTMLElement).click();
    expect(modals.dismiss.calls.mostRecent().args[1]).toBe('cancel');
  });
});
