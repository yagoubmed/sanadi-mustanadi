import { type ReactNode } from 'react';

export function Skeleton({ className = '', children }: { className?: string; children?: ReactNode }) {
  return (
    <div
      className={`animate-pulse rounded-md bg-muted ${className}`}
      aria-busy="true"
      aria-label="جاري التحميل / Loading"
    >
      {children}
    </div>
  );
}

export function SkeletonText({ lines = 3, className = '' }: { lines?: number; className?: string }) {
  return (
    <div className={`space-y-2 ${className}`} aria-busy="true" aria-label="جاري التحميل / Loading">
      {Array.from({ length: lines }).map((_, i) => (
        <div key={i} className={`h-4 ${i === lines - 1 ? 'w-2/3' : 'w-full'} rounded bg-muted animate-pulse`} />
      ))}
    </div>
  );
}
