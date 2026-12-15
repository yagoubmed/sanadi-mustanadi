import Link from 'next/link';

export function SkipLink() {
  return (
    <a
      href="#main-content"
      className="sr-only focus:not-sr-only focus:absolute focus:top-4 focus:left-4 focus:z-50 focus:px-4 focus:py-2 focus:bg-white focus:text-black focus:rounded focus:border focus:border-gray-300"
    >
      Skip to main content / تخطي إلى المحتوى الرئيسي / Aller au contenu principal
    </a>
  );
}
