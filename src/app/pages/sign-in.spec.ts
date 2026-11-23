import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AccessService } from '../core/access';
import { ApiClient } from '../core/api-client';
import { SignIn } from './sign-in';

describe('connected sign-in copy', () => {
  for (const provider of ['firebase', 'mock', 'unavailable'])
    it(provider + ' shows only known sign-in capabilities', async () => {
      const get =
        provider === 'unavailable'
          ? vi.fn().mockRejectedValue(new Error('offline'))
          : vi.fn().mockResolvedValue({ provider, dev_accounts: { items: [{ kind: 'staff', email: 'synthetic@example.com' }] } });
      TestBed.configureTestingModule({
        imports: [SignIn],
        providers: [
          provideRouter([]),
          { provide: AccessService, useValue: { mode: 'api', endedReason: Object.assign(() => null, { set: () => {} }) } },
          { provide: ApiClient, useValue: { get } },
        ],
      });
      const fixture = TestBed.createComponent(SignIn);
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
      const root = fixture.nativeElement as HTMLElement;
      expect(get).toHaveBeenCalledWith('/auth/methods', { anonymous: true });
      expect(root.textContent).not.toContain('Reset sample data');
      expect(root.textContent).not.toContain('Records on the pages are still sample');
      expect(root.textContent).toContain(provider === 'mock' ? 'Email or mobile number' : 'Staff email');
      expect(root.textContent?.includes('synthetic@example.com')).toBe(provider === 'mock');
      fixture.destroy();
    });
});
