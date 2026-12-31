'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Pencil, Plus, ShieldCheck, Trash2, X } from 'lucide-react';
import { api, endpoints, getToken } from '../lib/api';
import { formatDate, formatMoney } from '../lib/format';
import { t, type Locale, type TranslationKey } from '../lib/i18n';
import { useToast } from './ToastProvider';

type Row = Record<string, unknown>;
type Tr = (key: TranslationKey) => string;
type SectionKey =
  | 'overview' | 'users' | 'documents' | 'tasks' | 'translations' | 'reviews' | 'corrections'
  | 'reports' | 'memory' | 'languages' | 'categories' | 'providers' | 'policies'
  | 'copyright' | 'notifications' | 'audit' | 'credits' | 'creditRates';

interface Field {
  key: string;
  label: TranslationKey;
  type: 'text' | 'password' | 'number' | 'textarea' | 'select' | 'checkbox';
  options?: readonly string[];
  required?: boolean;
}

interface Dialog {
  title: string;
  method: 'POST' | 'PATCH' | 'DELETE';
  path: string;
  fields: Field[];
  values: Record<string, string | boolean>;
  success: TranslationKey;
  destructive?: boolean;
  target?: string;
}

const PAGE_SIZE = 25;

const sections: SectionKey[] = [
  'overview', 'users', 'documents', 'tasks', 'translations', 'reviews', 'corrections',
  'reports', 'memory', 'languages', 'categories', 'providers', 'policies',
  'copyright', 'notifications', 'audit', 'credits', 'creditRates',
];

const sectionPaths: Record<SectionKey, string> = {
  overview: '',
  users: '/admin/users/paged',
  documents: '/admin/documents',
  tasks: '/admin/tasks',
  translations: '/admin/translations',
  reviews: '/admin/reviews',
  corrections: '/admin/corrections',
  reports: '/admin/reports',
  memory: '/admin/memory',
  languages: '/admin/languages',
  categories: '/admin/categories',
  providers: '/admin/providers',
  policies: '/admin/policies',
  copyright: '/admin/copyright-reports',
  notifications: '/admin/notifications',
  audit: '/admin/audit',
  credits: '/admin/credit-entries',
  creditRates: '/admin/credit-rates',
};

const sectionTitles: Record<SectionKey, TranslationKey> = {
  overview: 'adminOverview',
  users: 'users',
  documents: 'documents',
  tasks: 'adminTasks',
  translations: 'adminTranslations',
  reviews: 'reviews',
  corrections: 'corrections',
  reports: 'adminReports',
  memory: 'adminMemory',
  languages: 'adminLanguages',
  categories: 'categories',
  providers: 'adminProviders',
  policies: 'adminPolicies',
  copyright: 'adminCopyrightReports',
  notifications: 'adminNotifications',
  audit: 'adminAudit',
  credits: 'adminCreditEntries',
  creditRates: 'adminCreditRates',
};

const pagedSections = new Set<SectionKey>([
  'users', 'documents', 'tasks', 'translations', 'reviews', 'corrections',
  'reports', 'memory', 'copyright', 'notifications', 'audit', 'credits',
]);

const columns: Record<SectionKey, { key: string; label: TranslationKey }[]> = {
  overview: [],
  users: [
    { key: 'displayName', label: 'displayName' }, { key: 'email', label: 'email' },
    { key: 'role.name', label: 'role' }, { key: 'isActive', label: 'isActive' },
    { key: '_count.ownedDocuments', label: 'documents' }, { key: 'createdAt', label: 'createdAt' },
  ],
  documents: [
    { key: 'title', label: 'title' }, { key: 'owner.email', label: 'owner' },
    { key: 'originalLanguage.code', label: 'language' }, { key: 'status', label: 'status' },
    { key: 'visibility', label: 'visibility' }, { key: '_count.blocks', label: 'segments' },
  ],
  tasks: [
    { key: 'document.title', label: 'document' }, { key: 'targetLanguage.code', label: 'targetLanguage' },
    { key: 'status', label: 'status' }, { key: 'progress', label: 'progress' },
    { key: 'requestedBy.email', label: 'email' }, { key: 'errorMessage', label: 'error' },
  ],
  translations: [
    { key: 'document.title', label: 'document' }, { key: 'targetLanguage.code', label: 'targetLanguage' },
    { key: 'status', label: 'status' }, { key: 'currentVersion.provider', label: 'provider' },
    { key: 'averageScore', label: 'reviews' }, { key: 'updatedAt', label: 'createdAt' },
  ],
  reviews: [
    { key: 'translation.document.title', label: 'document' },
    { key: 'translation.targetLanguage.code', label: 'targetLanguage' },
    { key: 'reviewer.email', label: 'email' }, { key: 'overallScore', label: 'reviews' },
    { key: 'comment', label: 'comment' }, { key: 'createdAt', label: 'createdAt' },
  ],
  corrections: [
    { key: 'translationVersion.translation.document.title', label: 'document' },
    { key: 'proposedBy.email', label: 'email' }, { key: 'state', label: 'state' },
    { key: 'proposedText', label: 'body' }, { key: 'createdAt', label: 'createdAt' },
  ],
  reports: [
    { key: 'translation.document.title', label: 'document' }, { key: 'severity', label: 'severity' },
    { key: 'status', label: 'status' }, { key: 'reporter.email', label: 'reporter' },
    { key: 'reason', label: 'reason' }, { key: 'createdAt', label: 'createdAt' },
  ],
  memory: [
    { key: 'sourceText', label: 'original' }, { key: 'translatedText', label: 'translated' },
    { key: 'targetLanguage.code', label: 'targetLanguage' }, { key: 'approvalStatus', label: 'approval' },
    { key: 'reuseCount', label: 'downloads' }, { key: 'createdAt', label: 'createdAt' },
  ],
  languages: [
    { key: 'code', label: 'code' }, { key: 'nameAr', label: 'nameAr' }, { key: 'nameEn', label: 'nameEn' },
    { key: 'direction', label: 'direction' }, { key: 'isSourceEnabled', label: 'isSourceEnabled' },
    { key: 'isTargetEnabled', label: 'isTargetEnabled' }, { key: 'isActive', label: 'isActive' },
  ],
  categories: [
    { key: 'slug', label: 'slug' }, { key: 'nameAr', label: 'nameAr' },
    { key: 'nameEn', label: 'nameEn' }, { key: 'nameFr', label: 'nameFr' },
  ],
  providers: [
    { key: 'code', label: 'code' }, { key: 'displayName', label: 'displayName' },
    { key: 'isEnabled', label: 'isActive' }, { key: 'models', label: 'adminProviders' },
  ],
  policies: [
    { key: 'name', label: 'title' }, { key: 'minReviewers', label: 'minReviewers' },
    { key: 'minAverageScore', label: 'minAverageScore' }, { key: 'isDefault', label: 'isDefault' },
    { key: 'isActive', label: 'isActive' },
  ],
  copyright: [
    { key: 'document.title', label: 'document' }, { key: 'reporter.email', label: 'reporter' },
    { key: 'reason', label: 'reason' }, { key: 'status', label: 'status' },
    { key: 'resolution', label: 'resolution' }, { key: 'createdAt', label: 'createdAt' },
  ],
  notifications: [
    { key: 'user.email', label: 'email' }, { key: 'title', label: 'title' },
    { key: 'body', label: 'body' }, { key: 'type', label: 'type' },
    { key: 'isRead', label: 'status' }, { key: 'createdAt', label: 'createdAt' },
  ],
  audit: [
    { key: 'action', label: 'status' }, { key: 'actor.email', label: 'email' },
    { key: 'entityType', label: 'type' }, { key: 'entityId', label: 'userId' },
    { key: 'createdAt', label: 'createdAt' },
  ],
  credits: [
    { key: 'payee.email', label: 'email' }, { key: 'sourceType', label: 'creditEntrySource' },
    { key: 'sourceLanguageCode', label: 'sourceLanguage' }, { key: 'targetLanguageCode', label: 'targetLanguage' },
    { key: 'sourceWords', label: 'sourceWords' }, { key: 'amountUsd', label: 'amount' },
    { key: 'status', label: 'status' }, { key: 'settledBy.email', label: 'settledBy' },
    { key: 'settlementNote', label: 'settlementNote' }, { key: 'createdAt', label: 'createdAt' },
  ],
  creditRates: [
    { key: 'sourceLanguage.code', label: 'sourceLanguage' }, { key: 'targetLanguage.code', label: 'targetLanguage' },
    { key: 'usdPerWords', label: 'usdPerWords' }, { key: 'wordBase', label: 'wordBase' },
    { key: 'correctionFactor', label: 'correctionShare' },
    { key: 'isActive', label: 'isActive' },
  ],
};

function readCell(row: Row, key: string): unknown {
  return key.split('.').reduce<unknown>((acc, part) => {
    if (acc && typeof acc === 'object') return (acc as Record<string, unknown>)[part];
    return undefined;
  }, row);
}

function cell(row: Row, key: string, tr: Tr): string {
  const value = readCell(row, key);
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? tr('isActive') : '—';
  if (Array.isArray(value)) return `${value.length}`;
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return String(record.email ?? record.title ?? record.code ?? record.nameEn ?? JSON.stringify(value));
  }
  const text = String(value);
  return text.length > 90 ? `${text.slice(0, 87)}...` : text;
}

function rowValue(row: Row, key: string): string {
  const value = readCell(row, key);
  return value === null || value === undefined ? '' : String(value);
}

function statusField(label: TranslationKey, options: readonly string[]): Field {
  return { key: 'status', label, type: 'select', options };
}

function deleteDialog(path: string, target: string, tr: Tr): Dialog {
  return {
    title: tr('delete'), method: 'DELETE', path, fields: [], values: {},
    success: 'adminDeleted', destructive: true, target,
  };
}

function addDialog(section: SectionKey, tr: Tr): Dialog | null {
  switch (section) {
    case 'users':
      return {
        title: tr('add'), method: 'POST', path: '/admin/users', success: 'adminCreated',
        fields: [
          { key: 'email', label: 'email', type: 'text', required: true },
          { key: 'password', label: 'password', type: 'password', required: true },
          { key: 'displayName', label: 'displayName', type: 'text', required: true },
          { key: 'role', label: 'role', type: 'select', options: ['GUEST', 'USER', 'TRANSLATOR', 'ADMIN'] },
          { key: 'interfaceLang', label: 'interfaceLanguage', type: 'select', options: ['ar', 'en', 'fr'] },
          { key: 'isActive', label: 'isActive', type: 'checkbox' },
        ],
        values: { role: 'USER', interfaceLang: 'ar', isActive: true },
      };
    case 'languages':
      return {
        title: tr('add'), method: 'POST', path: '/admin/languages', success: 'adminCreated',
        fields: [
          { key: 'code', label: 'code', type: 'text', required: true },
          { key: 'nameAr', label: 'nameAr', type: 'text', required: true },
          { key: 'nameEn', label: 'nameEn', type: 'text', required: true },
          { key: 'nameFr', label: 'nameFr', type: 'text', required: true },
          { key: 'direction', label: 'direction', type: 'select', options: ['ltr', 'rtl'] },
        ],
        values: { direction: 'ltr' },
      };
    case 'categories':
      return {
        title: tr('add'), method: 'POST', path: '/admin/categories', success: 'adminCreated',
        fields: [
          { key: 'slug', label: 'slug', type: 'text', required: true },
          { key: 'nameAr', label: 'nameAr', type: 'text', required: true },
          { key: 'nameEn', label: 'nameEn', type: 'text', required: true },
          { key: 'nameFr', label: 'nameFr', type: 'text', required: true },
        ],
        values: {},
      };
    case 'providers':
      return {
        title: tr('add'), method: 'POST', path: '/admin/providers', success: 'adminCreated',
        fields: [
          { key: 'code', label: 'code', type: 'text', required: true },
          { key: 'displayName', label: 'displayName', type: 'text', required: true },
          { key: 'isEnabled', label: 'isActive', type: 'checkbox' },
        ],
        values: { isEnabled: true },
      };
    case 'policies':
      return {
        title: tr('add'), method: 'POST', path: '/admin/policies', success: 'adminCreated',
        fields: [
          { key: 'name', label: 'title', type: 'text', required: true },
          { key: 'minReviewers', label: 'minReviewers', type: 'number' },
          { key: 'minAverageScore', label: 'minAverageScore', type: 'number' },
          { key: 'isDefault', label: 'isDefault', type: 'checkbox' },
        ],
        values: { minReviewers: '5', minAverageScore: '4.5', isDefault: false },
      };
    case 'creditRates':
      return {
        title: tr('add'), method: 'POST', path: '/admin/credit-rates', success: 'adminCreated',
        fields: [
          { key: 'sourceLanguageId', label: 'sourceLanguage', type: 'text', required: true },
          { key: 'targetLanguageId', label: 'targetLanguage', type: 'text', required: true },
          { key: 'usdPerWords', label: 'usdPerWords', type: 'number', required: true },
          { key: 'wordBase', label: 'wordBase', type: 'number', required: true },
          { key: 'correctionFactor', label: 'correctionShare', type: 'number', required: true },
        ],
        values: { usdPerWords: '1', wordBase: '100', correctionFactor: '0.25' },
      };
    case 'notifications':
      return {
        title: tr('add'), method: 'POST', path: '/admin/notifications', success: 'adminNotificationSent',
        fields: [
          { key: 'userId', label: 'userId', type: 'text', required: true },
          { key: 'type', label: 'type', type: 'text' },
          { key: 'title', label: 'title', type: 'text', required: true },
          { key: 'body', label: 'body', type: 'textarea', required: true },
        ],
        values: { type: 'ADMIN_MESSAGE' },
      };
    default:
      return null;
  }
}

function rowDialogs(section: SectionKey, row: Row, tr: Tr): Dialog[] {
  const id = rowValue(row, 'id') || rowValue(row, 'code');
  const name = cell(row, ['title', 'displayName', 'email', 'code', 'name'].find((key) => readCell(row, key) !== undefined) ?? 'id', tr);

  switch (section) {
    case 'users':
      return [
        {
          title: tr('edit'), method: 'PATCH', path: `/admin/users/${id}`, success: 'adminUpdated',
          fields: [
            { key: 'displayName', label: 'displayName', type: 'text', required: true },
            { key: 'email', label: 'email', type: 'text', required: true },
            { key: 'interfaceLang', label: 'interfaceLanguage', type: 'select', options: ['ar', 'en', 'fr'] },
          ],
          values: { displayName: rowValue(row, 'displayName'), email: rowValue(row, 'email'), interfaceLang: rowValue(row, 'interfaceLang') || 'ar' },
        },
        {
          title: tr('changeRole'), method: 'PATCH', path: `/admin/users/${id}/role`, success: 'adminRoleUpdated',
          fields: [{ key: 'role', label: 'role', type: 'select', options: ['GUEST', 'USER', 'TRANSLATOR', 'ADMIN'] }],
          values: { role: rowValue(row, 'role.name') || 'USER' },
        },
        {
          title: tr('changeStatus'), method: 'PATCH', path: `/admin/users/${id}/active`, success: 'adminStatusUpdated',
          fields: [{ key: 'isActive', label: 'isActive', type: 'checkbox' }],
          values: { isActive: Boolean(row.isActive) },
        },
        deleteDialog(`/admin/users/${id}`, name, tr),
      ];
    case 'documents':
      return [
        {
          title: tr('edit'), method: 'PATCH', path: `/admin/documents/${id}`, success: 'adminUpdated',
          fields: [
            { key: 'title', label: 'title', type: 'text', required: true },
            { key: 'authorName', label: 'author', type: 'text' },
            { key: 'status', label: 'status', type: 'select', options: ['UPLOADED', 'EXTRACTING', 'READY', 'FAILED', 'UNDER_COPYRIGHT_REVIEW'] },
            { key: 'visibility', label: 'visibility', type: 'select', options: ['PRIVATE', 'UNLISTED', 'PUBLIC'] },
            { key: 'underCopyrightReview', label: 'restrictDocument', type: 'checkbox' },
          ],
          values: {
            title: rowValue(row, 'title'), authorName: rowValue(row, 'authorName'),
            status: rowValue(row, 'status') || 'READY', visibility: rowValue(row, 'visibility') || 'PRIVATE',
            underCopyrightReview: Boolean(row.underCopyrightReview),
          },
        },
        { ...deleteDialog(`/admin/documents/${id}`, name, tr), path: `/admin/documents/${id}` },
      ];
    case 'tasks':
      return [
        {
          title: tr('changeStatus'), method: 'PATCH', path: `/admin/tasks/${id}/status`, success: 'adminStatusUpdated',
          fields: [statusField('status', ['QUEUED', 'RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED'])],
          values: { status: rowValue(row, 'status') || 'QUEUED' },
        },
        deleteDialog(`/admin/tasks/${id}`, name, tr),
      ];
    case 'translations':
      return [
        {
          title: tr('changeStatus'), method: 'PATCH', path: `/admin/translations/${id}/status`, success: 'adminStatusUpdated',
          fields: [statusField('status', ['PENDING', 'APPROVED', 'REJECTED'])],
          values: { status: rowValue(row, 'status') || 'PENDING' },
        },
        deleteDialog(`/admin/translations/${id}`, name, tr),
      ];
    case 'reviews':
      return [
        {
          title: tr('edit'), method: 'PATCH', path: `/admin/reviews/${id}`, success: 'adminUpdated',
          fields: [{ key: 'comment', label: 'comment', type: 'textarea' }],
          values: { comment: rowValue(row, 'comment') },
        },
        deleteDialog(`/admin/reviews/${id}`, name, tr),
      ];
    case 'corrections':
      return [
        {
          title: tr('changeState'), method: 'PATCH', path: `/admin/corrections/${id}/state`, success: 'adminStatusUpdated',
          fields: [{ key: 'state', label: 'state', type: 'select', options: ['PROPOSED', 'ACCEPTED', 'REJECTED'] }],
          values: { state: rowValue(row, 'state') || 'PROPOSED' },
        },
        deleteDialog(`/admin/corrections/${id}`, name, tr),
      ];
    case 'reports':
      return [
        {
          title: tr('changeStatus'), method: 'PATCH', path: `/admin/reports/${id}/status`, success: 'adminStatusUpdated',
          fields: [statusField('status', ['OPEN', 'RESOLVED', 'DISMISSED'])],
          values: { status: rowValue(row, 'status') || 'OPEN' },
        },
        deleteDialog(`/admin/reports/${id}`, name, tr),
      ];
    case 'memory':
      return [
        {
          title: tr('changeStatus'), method: 'PATCH', path: `/admin/memory/${id}/approval`, success: 'adminStatusUpdated',
          fields: [statusField('status', ['APPROVED', 'PENDING', 'REJECTED'])],
          values: { status: rowValue(row, 'approvalStatus') || 'PENDING' },
        },
        deleteDialog(`/admin/memory/${id}`, name, tr),
      ];
    case 'languages':
      return [
        {
          title: tr('edit'), method: 'PATCH', path: `/admin/languages/${id}`, success: 'adminUpdated',
          fields: [
            { key: 'code', label: 'code', type: 'text', required: true },
            { key: 'nameAr', label: 'nameAr', type: 'text', required: true },
            { key: 'nameEn', label: 'nameEn', type: 'text', required: true },
            { key: 'nameFr', label: 'nameFr', type: 'text', required: true },
            { key: 'direction', label: 'direction', type: 'select', options: ['ltr', 'rtl'] },
            { key: 'isSourceEnabled', label: 'isSourceEnabled', type: 'checkbox' },
            { key: 'isTargetEnabled', label: 'isTargetEnabled', type: 'checkbox' },
            { key: 'isActive', label: 'isActive', type: 'checkbox' },
          ],
          values: {
            code: rowValue(row, 'code'), nameAr: rowValue(row, 'nameAr'), nameEn: rowValue(row, 'nameEn'),
            nameFr: rowValue(row, 'nameFr'), direction: rowValue(row, 'direction') || 'ltr',
            isSourceEnabled: Boolean(row.isSourceEnabled), isTargetEnabled: Boolean(row.isTargetEnabled),
            isActive: Boolean(row.isActive),
          },
        },
        deleteDialog(`/admin/languages/${id}`, name, tr),
      ];
    case 'categories':
      return [
        {
          title: tr('edit'), method: 'PATCH', path: `/admin/categories/${id}`, success: 'adminUpdated',
          fields: [
            { key: 'slug', label: 'slug', type: 'text', required: true },
            { key: 'nameAr', label: 'nameAr', type: 'text', required: true },
            { key: 'nameEn', label: 'nameEn', type: 'text', required: true },
            { key: 'nameFr', label: 'nameFr', type: 'text', required: true },
          ],
          values: {
            slug: rowValue(row, 'slug'), nameAr: rowValue(row, 'nameAr'),
            nameEn: rowValue(row, 'nameEn'), nameFr: rowValue(row, 'nameFr'),
          },
        },
        deleteDialog(`/admin/categories/${id}`, name, tr),
      ];
    case 'providers':
      return [
        {
          title: tr('changeStatus'), method: 'PATCH', path: `/admin/providers/${id}`, success: 'adminStatusUpdated',
          fields: [{ key: 'isEnabled', label: 'isActive', type: 'checkbox' }],
          values: { isEnabled: Boolean(row.isEnabled) },
        },
        deleteDialog(`/admin/providers/${id}`, name, tr),
      ];
    case 'policies':
      return [
        {
          title: tr('edit'), method: 'PATCH', path: `/admin/policies/${id}`, success: 'adminUpdated',
          fields: [
            { key: 'name', label: 'title', type: 'text', required: true },
            { key: 'minReviewers', label: 'minReviewers', type: 'number' },
            { key: 'minAverageScore', label: 'minAverageScore', type: 'number' },
            { key: 'isDefault', label: 'isDefault', type: 'checkbox' },
            { key: 'isActive', label: 'isActive', type: 'checkbox' },
          ],
          values: {
            name: rowValue(row, 'name'), minReviewers: rowValue(row, 'minReviewers'),
            minAverageScore: rowValue(row, 'minAverageScore'),
            isDefault: Boolean(row.isDefault), isActive: Boolean(row.isActive),
          },
        },
        deleteDialog(`/admin/policies/${id}`, name, tr),
      ];
    case 'copyright':
      return [
        {
          title: tr('resolve'), method: 'PATCH', path: `/admin/copyright-reports/${id}`, success: 'adminResolved',
          fields: [
            statusField('status', ['OPEN', 'RESOLVED', 'DISMISSED']),
            { key: 'resolution', label: 'resolution', type: 'textarea', required: true },
            { key: 'restrictDocument', label: 'restrictDocument', type: 'checkbox' },
          ],
          values: {
            status: rowValue(row, 'status') || 'OPEN', resolution: rowValue(row, 'resolution'),
            restrictDocument: false,
          },
        },
        deleteDialog(`/admin/copyright-reports/${id}`, name, tr),
      ];
    case 'notifications':
      return [deleteDialog(`/admin/notifications/${id}`, name, tr)];
    case 'credits':
      if (rowValue(row, 'status') === 'SETTLED') return [];
      return [{
        title: tr('settle'), method: 'POST', path: `/admin/credit-entries/${id}/settle`, success: 'adminSettled',
        fields: [{ key: 'note', label: 'settlementNote', type: 'textarea', required: true }],
        values: {},
      }];
    case 'creditRates':
      return [
        {
          title: tr('edit'), method: 'PATCH', path: `/admin/credit-rates/${id}`, success: 'adminUpdated',
          fields: [
            { key: 'usdPerWords', label: 'usdPerWords', type: 'number', required: true },
            { key: 'wordBase', label: 'wordBase', type: 'number', required: true },
            { key: 'correctionFactor', label: 'correctionShare', type: 'number', required: true },
            { key: 'isActive', label: 'isActive', type: 'checkbox' },
          ],
          values: {
            usdPerWords: rowValue(row, 'usdPerWords'),
            wordBase: rowValue(row, 'wordBase'),
            correctionFactor: rowValue(row, 'correctionFactor'),
            isActive: Boolean(row.isActive),
          },
        },
        deleteDialog(`/admin/credit-rates/${id}`, name, tr),
      ];
    default:
      return [];
  }
}

export function AdminView({ locale }: { locale: Locale }) {
  const [section, setSection] = useState<SectionKey>('overview');
  const [rows, setRows] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [analytics, setAnalytics] = useState<Record<string, unknown> | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const notify = useToast();
  const tr = (key: TranslationKey) => t(locale, key);

  useEffect(() => {
    if (!getToken()) window.location.href = `/${locale}/login`;
    endpoints.analytics().then(setAnalytics).catch(() => undefined);
  }, [locale]);

  useEffect(() => {
    if (section === 'overview') return;
    let active = true;
    const params = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
    if (search.trim()) params.set('search', search.trim());
    const url = pagedSections.has(section) ? `${sectionPaths[section]}?${params}` : sectionPaths[section];
    setLoading(true);
    api<Row[] | { items: Row[]; total: number }>(url)
      .then((data) => {
        if (!active) return;
        const result = Array.isArray(data) ? { items: data, total: data.length } : data;
        setRows(result.items);
        setTotal(result.total);
        setError('');
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : t(locale, 'error'));
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [section, page, search, refresh, locale]);

  const submit = async () => {
    if (!dialog) return;
    const body: Record<string, unknown> = {};
    for (const field of dialog.fields) {
      const value = dialog.values[field.key];
      if (field.required && (typeof value !== 'string' || value.trim() === '')) {
        notify(t(locale, 'error'), 'error');
        return;
      }
      if (field.type === 'checkbox') body[field.key] = Boolean(value);
      else if (typeof value === 'string' && value.trim() !== '') body[field.key] = value;
    }
    setBusy(true);
    try {
      await api(dialog.path, {
        method: dialog.method,
        ...(dialog.method === 'DELETE' ? {} : { body: JSON.stringify(body) }),
      });
      notify(tr(dialog.success), 'success');
      setDialog(null);
      setRefresh((value) => value + 1);
      endpoints.analytics().then(setAnalytics).catch(() => undefined);
    } catch (err) {
      const message = err instanceof Error ? err.message : tr('error');
      setError(message);
      notify(message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const changeSection = (next: SectionKey) => {
    setSection(next);
    setPage(1);
    setSearch('');
    setSearchInput('');
    setError('');
    setDialog(null);
  };

  const cards = analytics ? [
    [tr('users'), analytics.users], [tr('documents'), analytics.documents],
    [tr('adminTasks'), analytics.tasks], [tr('segments'), analytics.segments],
    [tr('approved'), analytics.approved], [tr('pending'), analytics.pending],
    [tr('rejected'), analytics.rejected], [tr('adminReports'), analytics.reports],
    [tr('corrections'), analytics.corrections], [tr('adminMemory'), analytics.memoryEntries],
    [tr('downloads'), analytics.downloads], [tr('readingHistory'), analytics.readingSessions],
    [tr('outstandingCredit'), analytics.outstandingCreditUsd], [tr('settledCredit'), analytics.settledCreditUsd],
  ] : [];

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const create = addDialog(section, tr);

  return (
    <div className="mx-auto max-w-7xl px-4 py-8">
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="section-kicker">{t(locale, 'digitalLibrary')}</p>
          <h1 className="flex items-center gap-2 text-2xl font-extrabold tracking-tight text-navy-900 md:text-3xl"><ShieldCheck size={24} className="text-gold-600" /> {tr('admin')}</h1>
          <p className="mt-1 text-sm text-slate-500">{tr('adminPanelHelp')}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {section === 'documents' && <Link href={`/${locale}/upload`} className="btn-secondary !py-2 !text-xs"><Plus size={15} /> {tr('uploadDocument')}</Link>}
          {create && (
            <button type="button" className="btn-primary !py-2 !text-xs" onClick={() => setDialog(create)}>
              <Plus size={15} /> {create.title}
            </button>
          )}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[240px_minmax(0,1fr)]">
        <aside className="card h-fit p-3 lg:sticky lg:top-24">
          <p className="px-2 pb-2 text-[11px] font-bold uppercase tracking-[0.12em] text-slate-500">{tr('admin')}</p>
          <nav className="space-y-1" aria-label={tr('admin')}>
            {sections.map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => changeSection(key)}
                className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-start text-sm transition ${section === key ? 'bg-parchment-100 font-semibold text-navy-900 ring-1 ring-parchment-200' : 'text-slate-600 hover:bg-parchment-50 hover:text-navy-900'}`}
              >
                <span className="truncate">{tr(sectionTitles[key])}</span>
                {section === key && <span className="ms-2 h-1.5 w-1.5 shrink-0 rounded-full bg-gold-500" />}
              </button>
            ))}
          </nav>
        </aside>

        <main className="min-w-0">
          <div className="card mb-4 p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.08em] text-slate-500">{tr('admin')}</p>
                <h2 className="mt-1 text-lg font-bold text-navy-900">{tr(sectionTitles[section])}</h2>
              </div>
              <div className="flex items-center gap-2">
                {pagedSections.has(section) && <span className="chip">{tr('total')}: {total}</span>}
                <span className="chip">{loading ? tr('loading') : section === 'overview' ? tr('adminOverview') : `${tr('page')} ${page}`}</span>
              </div>
            </div>
          </div>

      {error && <p className="mb-5 rounded-xl border border-red-100 bg-red-50 p-3 text-sm text-red-700">{error}</p>}

      {section === 'overview' ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {cards.map(([label, value]) => (
              <div key={String(label)} className="card p-5">
                <div className="text-xs font-medium text-slate-500">{String(label)}</div>
                <div className="mt-2 text-2xl font-extrabold tracking-tight text-navy-900">{String(value ?? 0)}</div>
              </div>
            ))}
          </div>
          <p className="mt-6 text-xs text-slate-500">{tr('adminSelfGuard')}</p>
        </>
      ) : (
        <>
          {pagedSections.has(section) && (
            <form
              className="mb-4 flex gap-2"
              onSubmit={(event) => { event.preventDefault(); setPage(1); setSearch(searchInput); }}
            >
              <input
                className="input max-w-sm"
                placeholder={tr('search')}
                value={searchInput}
                onChange={(event) => setSearchInput(event.target.value)}
              />
              <button type="submit" className="btn-secondary text-xs">{tr('search')}</button>
              {search && (
                <button type="button" className="btn-secondary text-xs" onClick={() => { setSearch(''); setSearchInput(''); setPage(1); }}>
                  {tr('cancel')}
                </button>
              )}
            </form>
          )}

          <div className="card overflow-hidden"><div className="overflow-x-auto">
            <table className={`w-full ${section === 'credits' ? 'min-w-[1180px] table-fixed' : 'min-w-[720px]'} text-sm`}>
              {section === 'credits' && (
                <colgroup>
                  <col style={{ width: '150px' }} />
                  <col style={{ width: '130px' }} />
                  <col style={{ width: '80px' }} />
                  <col style={{ width: '80px' }} />
                  <col style={{ width: '80px' }} />
                  <col style={{ width: '100px' }} />
                  <col style={{ width: '90px' }} />
                  <col style={{ width: '130px' }} />
                  <col style={{ width: '190px' }} />
                  <col style={{ width: '110px' }} />
                  <col style={{ width: '80px' }} />
                </colgroup>
              )}
              <thead className="bg-parchment-50 text-xs font-semibold uppercase tracking-[0.04em] text-slate-500">
                <tr>
                  {columns[section].map((column) => <th key={column.key} className="px-3 py-3 text-start">{tr(column.label)}</th>)}
                  <th className="px-3 py-3 text-start">{tr('actions')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 ? (
                  <tr><td className="px-3 py-6 text-center text-slate-500" colSpan={columns[section].length + 1}>{loading ? tr('loading') : tr('noRows')}</td></tr>
                ) : rows.map((row, index) => {
                  const actions = rowDialogs(section, row, tr);
                  const actionCells = (
                    <td className="px-3 py-3">
                      <div className="flex flex-wrap items-center gap-2">
                        {section === 'documents' && (
                          <Link className="font-semibold text-brand-600 hover:underline" href={`/${locale}/documents/${rowValue(row, 'id')}`}>{tr('details')}</Link>
                        )}
                        {actions.length === 0 && <span className="chip">{tr('readOnly')}</span>}
                        {actions.map((action) => (
                          <button
                            key={`${action.method}-${action.path}-${action.title}`}
                            type="button"
                            onClick={() => setDialog(action)}
                            className={`inline-flex items-center gap-1 font-semibold hover:underline ${action.destructive ? 'text-red-600' : 'text-navy-700'}`}
                          >
                            {action.destructive ? <Trash2 size={13} /> : <Pencil size={13} />}
                            {action.title}
                          </button>
                        ))}
                      </div>
                    </td>
                  );

                  if (section === 'credits') {
                    const status = rowValue(row, 'status');
                    const sourceType = rowValue(row, 'sourceType');
                    return (
                      <tr key={rowValue(row, 'id') || index} className="border-t border-slate-100 align-top hover:bg-slate-50/60">
                        <td className="px-3 py-3 text-xs">
                          <div className="truncate font-medium text-slate-700" title={rowValue(row, 'payee.email')}>{rowValue(row, 'payee.email') || '—'}</div>
                        </td>
                        <td className="px-3 py-3 text-xs">
                          <span className="chip whitespace-nowrap">
                            {sourceType === 'CORRECTION_ACCEPTED' ? tr('correctionAccepted') : tr('translationApproval')}
                          </span>
                        </td>
                        <td className="px-3 py-3 text-xs">
                          <span dir="ltr" className="inline-block font-medium">{rowValue(row, 'sourceLanguageCode') || '—'}</span>
                        </td>
                        <td className="px-3 py-3 text-xs">
                          <span dir="ltr" className="inline-block font-medium">{rowValue(row, 'targetLanguageCode') || '—'}</span>
                        </td>
                        <td className="px-3 py-3 text-xs">
                          <span dir="ltr" className="inline-block tabular-nums">{rowValue(row, 'sourceWords') || '0'}</span>
                        </td>
                        <td className="px-3 py-3 text-xs font-semibold">
                          <span dir="ltr" className="inline-block whitespace-nowrap tabular-nums">
                            {formatMoney(Number(readCell(row, 'amountUsd') ?? 0), locale)}
                          </span>
                        </td>
                        <td className="px-3 py-3 text-xs">
                          <span className={`chip whitespace-nowrap ${status === 'SETTLED' ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-800'}`}>
                            {status === 'SETTLED' ? tr('settled') : tr('outstanding')}
                          </span>
                        </td>
                        <td className="px-3 py-3 text-xs">
                          <div className="truncate text-slate-700" title={rowValue(row, 'settledBy.email')}>
                            {rowValue(row, 'settledBy.email') || '—'}
                          </div>
                        </td>
                        <td className="px-3 py-3 text-xs text-slate-500">
                          <div className="line-clamp-2 break-words" title={rowValue(row, 'settlementNote')}>{rowValue(row, 'settlementNote') || '—'}</div>
                        </td>
                        <td className="whitespace-nowrap px-3 py-3 text-xs">{formatDate(rowValue(row, 'createdAt') || null, locale)}</td>
                        {actionCells}
                      </tr>
                    );
                  }

                  return (
                    <tr key={rowValue(row, 'id') || rowValue(row, 'code') || index} className="border-t border-slate-100 align-top hover:bg-slate-50/60">
                      {columns[section].map((column) => {
                        const isMoney = column.key === 'amountUsd' || column.key === 'usdPerWords';
                        const isNumber = isMoney || column.key === 'sourceWords' || column.key === 'wordBase';
                        return (
                          <td key={column.key} className="px-3 py-3 text-xs text-slate-700">
                            {isMoney ? (
                              <span dir="ltr" className="inline-block whitespace-nowrap tabular-nums">
                                {formatMoney(Number(readCell(row, column.key) ?? 0), locale)}
                              </span>
                            ) : isNumber ? (
                              <span dir="ltr" className="inline-block tabular-nums">{cell(row, column.key, tr)}</span>
                            ) : cell(row, column.key, tr)}
                          </td>
                        );
                      })}
                      {actionCells}
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </div>
          </div>

          {pagedSections.has(section) && (
            <div className="mt-4 flex items-center justify-between text-xs text-slate-500">
              <span>{tr('total')}: {total}</span>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  className="inline-flex items-center gap-1 font-semibold disabled:opacity-40"
                  disabled={page <= 1}
                  onClick={() => setPage((value) => Math.max(1, value - 1))}
                >
                  <ChevronLeft size={14} /> {tr('previous')}
                </button>
                <span>{tr('page')} {page} / {totalPages}</span>
                <button
                  type="button"
                  className="inline-flex items-center gap-1 font-semibold disabled:opacity-40"
                  disabled={page >= totalPages}
                  onClick={() => setPage((value) => value + 1)}
                >
                  {tr('next')} <ChevronRight size={14} />
                </button>
              </div>
            </div>
          )}
        </>
      )}
        </main>
      </div>

      {dialog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true">
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl bg-white p-6 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-xl font-bold">{dialog.title}</h2>
              <button type="button" aria-label={tr('close')} onClick={() => setDialog(null)}><X size={18} /></button>
            </div>
            {dialog.destructive ? (
              <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">
                {tr('deleteWarning').replace('{{name}}', dialog.target ?? '')}
              </p>
            ) : (
              <div className="space-y-4">
                {dialog.fields.map((field) => (
                  <div key={field.key}>
                    <label className="label">{tr(field.label)}</label>
                    {field.type === 'checkbox' ? (
                      <input
                        type="checkbox"
                        className="mt-1 h-4 w-4"
                        checked={Boolean(dialog.values[field.key])}
                        onChange={(event) => setDialog({ ...dialog, values: { ...dialog.values, [field.key]: event.target.checked } })}
                      />
                    ) : field.type === 'select' ? (
                      <select
                        className="input"
                        value={String(dialog.values[field.key] ?? '')}
                        onChange={(event) => setDialog({ ...dialog, values: { ...dialog.values, [field.key]: event.target.value } })}
                      >
                        {(field.options ?? []).map((option) => <option key={option} value={option}>{option}</option>)}
                      </select>
                    ) : field.type === 'textarea' ? (
                      <textarea
                        className="input min-h-24"
                        value={String(dialog.values[field.key] ?? '')}
                        onChange={(event) => setDialog({ ...dialog, values: { ...dialog.values, [field.key]: event.target.value } })}
                      />
                    ) : (
                      <input
                        className="input"
                        type={field.type === 'password' ? 'password' : field.type === 'number' ? 'number' : 'text'}
                        value={String(dialog.values[field.key] ?? '')}
                        onChange={(event) => setDialog({ ...dialog, values: { ...dialog.values, [field.key]: event.target.value } })}
                      />
                    )}
                  </div>
                ))}
              </div>
            )}
            <div className="mt-6 flex justify-end gap-2">
              <button type="button" className="btn-secondary text-xs" onClick={() => setDialog(null)}>{tr('cancel')}</button>
              <button
                type="button"
                className={`text-xs ${dialog.destructive ? 'rounded-lg bg-red-600 px-4 py-2 text-white disabled:opacity-50' : 'btn-primary'}`}
                disabled={busy}
                onClick={submit}
              >
                {busy ? tr('saving') : dialog.destructive ? tr('confirmDelete') : tr('saveChanges')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
