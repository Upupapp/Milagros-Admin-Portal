import { Component, inject, input, signal } from '@angular/core';
import { AssessmentEvidence, AssessmentReviewStore } from '../core/assessment-review';
import { fileSize, fileType } from '../core/files-api';
import { ImageViewer } from './image-viewer';
@Component({
  selector: 'app-assessment-evidence',
  imports: [ImageViewer],
  template: `
<article class="member stack"><p>{{evidence().name}} · {{evidence().type}} · {{evidence().size}} bytes · {{evidence().source}} · local session only</p>
@if(store.evidenceAvailable(evidence())){@let url=store.media.get(evidence().id)!.url!;
@if(evidence().type.startsWith('image/')){<img [src]="url" [alt]="'Local evidence preview: '+evidence().name" style="max-width:100%;height:auto" />}
<div class="wrap">@if(evidence().type.startsWith('image/')){<button type="button" class="btn" (click)="viewing.set(true)">Open {{evidence().name}} ({{context()}})</button>}@else{<a class="btn" [href]="url" target="_blank" rel="noopener noreferrer">Open {{evidence().name}} ({{context()}})</a>}<a class="btn" [href]="url" [download]="evidence().name">Download {{evidence().name}} ({{context()}})</a></div><p>Opens the original local bytes. PDF viewing depends on your browser; use Download if a viewer is unavailable. No file is uploaded.</p>
@if(viewing()){<app-image-viewer [name]="evidence().name" [detail]="context()+' · '+kind(evidence().type)+' · '+size(evidence().size)" [src]="url" [mime]="evidence().type" (closed)="viewing.set(false)" />}
}@else{<p class="note warn" role="status">Evidence bytes unavailable in this session. Metadata alone cannot establish reviewed content. Obtain the original file or return the assessment for correction; validation is blocked.</p>}</article>`,
  styleUrls: ['./vulnerability.css', './centres.css'],
})
export class AssessmentEvidenceView {
  readonly evidence = input.required<AssessmentEvidence>();
  readonly context = input.required<string>();
  readonly store = inject(AssessmentReviewStore);
  /** The image is open in the pop-up (tester, 14 Dec 2026: images open in a pop-up, not a new tab). */
  readonly viewing = signal(false);
  readonly kind = fileType;
  readonly size = fileSize;
}
