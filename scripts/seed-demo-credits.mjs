import { PrismaClient, RoleName } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();
const round4 = (value) => Math.round(value * 10000) / 10000;
const daysAgo = (days) => new Date(Date.now() - days * 86400000);

/**
 * Demo-only ledger rows. They are deliberately not attached to real documents
 * or translations: their stable synthetic sourceIds are unique, so re-running
 * the seed cannot create duplicate earnings or alter existing real balances.
 */
const people = [
  {
    email: 'layla@sanadi.local',
    password: 'Translator12345!',
    displayName: 'ليلى الحربي — مترجمة تجريبية',
    entries: [
      { key: 'approval-1', sourceType: 'TRANSLATION_APPROVAL', source: 'en', target: 'ar', words: 1500, factor: 1, status: 'OUTSTANDING', days: 2 },
      { key: 'approval-2', sourceType: 'TRANSLATION_APPROVAL', source: 'fr', target: 'ar', words: 800, factor: 1, status: 'OUTSTANDING', days: 5 },
      { key: 'approval-3', sourceType: 'TRANSLATION_APPROVAL', source: 'en', target: 'fr', words: 600, factor: 1, status: 'OUTSTANDING', days: 9 },
      { key: 'correction-1', sourceType: 'CORRECTION_ACCEPTED', source: 'ar', target: 'en', words: 400, factor: 0.25, status: 'SETTLED', days: 14 },
    ],
  },
  {
    email: 'omar@sanadi.local',
    password: 'Translator12345!',
    displayName: 'عمر منصور — مترجم تجريبي',
    entries: [
      { key: 'approval-1', sourceType: 'TRANSLATION_APPROVAL', source: 'fr', target: 'ar', words: 1200, factor: 1, status: 'OUTSTANDING', days: 1 },
      { key: 'correction-1', sourceType: 'CORRECTION_ACCEPTED', source: 'en', target: 'ar', words: 1000, factor: 0.25, status: 'OUTSTANDING', days: 3 },
      { key: 'approval-2', sourceType: 'TRANSLATION_APPROVAL', source: 'en', target: 'fr', words: 900, factor: 1, status: 'SETTLED', days: 20 },
    ],
  },
  {
    email: 'fatima@sanadi.local',
    password: 'Corrector12345!',
    displayName: 'فاطمة الزهراء — مصححة تجريبية',
    entries: [
      { key: 'correction-1', sourceType: 'CORRECTION_ACCEPTED', source: 'ar', target: 'fr', words: 2000, factor: 0.25, status: 'OUTSTANDING', days: 4 },
      { key: 'correction-2', sourceType: 'CORRECTION_ACCEPTED', source: 'fr', target: 'ar', words: 1400, factor: 0.25, status: 'OUTSTANDING', days: 7 },
      { key: 'correction-3', sourceType: 'CORRECTION_ACCEPTED', source: 'en', target: 'ar', words: 800, factor: 0.25, status: 'SETTLED', days: 18 },
    ],
  },
];

async function main() {
  const translatorRole = await prisma.role.findUniqueOrThrow({ where: { name: RoleName.TRANSLATOR } });
  const admin = await prisma.user.findUnique({ where: { email: 'admin@sanadi.local' }, select: { id: true } });

  for (const person of people) {
    const user = await prisma.user.upsert({
      where: { email: person.email },
      create: {
        email: person.email,
        passwordHash: await bcrypt.hash(person.password, 12),
        displayName: person.displayName,
        roleId: translatorRole.id,
        interfaceLang: 'ar',
        isActive: true,
        emailVerified: true,
      },
      update: {
        passwordHash: await bcrypt.hash(person.password, 12),
        displayName: person.displayName,
        roleId: translatorRole.id,
        isActive: true,
      },
      select: { id: true, email: true, displayName: true },
    });

    for (const entry of person.entries) {
      const sourceId = `demo:${person.email}:${entry.key}`;
      const amountUsd = round4((entry.words / 100) * 1 * entry.factor);
      const createdAt = daysAgo(entry.days);
      const settledAt = entry.status === 'SETTLED' ? daysAgo(Math.max(0, entry.days - 2)) : null;
      const record = await prisma.translationCreditEntry.upsert({
        where: { sourceType_sourceId: { sourceType: entry.sourceType, sourceId } },
        create: {
          payeeId: user.id,
          payeeName: user.displayName,
          payeeEmail: user.email,
          sourceType: entry.sourceType,
          sourceId,
          sourceLanguageCode: entry.source,
          targetLanguageCode: entry.target,
          sourceWords: entry.words,
          usdPerWords: 1,
          wordBase: 100,
          factor: entry.factor,
          amountUsd,
          rateSource: 'default',
          status: entry.status,
          settledById: settledAt ? admin?.id ?? null : null,
          settledAt,
          settlementNote: settledAt ? 'تسوية تجريبية لبيانات العرض.' : null,
          createdAt,
        },
        update: {},
        select: { id: true, status: true, amountUsd: true },
      });
      if (settledAt && record.status === 'SETTLED') {
        const existingAudit = await prisma.auditLog.count({
          where: {
            action: 'ADMIN_CREDIT_SETTLED',
            entityType: 'TranslationCreditEntry',
            entityId: record.id,
          },
        });
        if (existingAudit === 0) {
          await prisma.auditLog.create({
            data: {
              actorId: admin?.id ?? null,
              action: 'ADMIN_CREDIT_SETTLED',
              entityType: 'TranslationCreditEntry',
              entityId: record.id,
              metadata: {
                demo: true,
                payeeEmail: user.email,
                amountUsd: record.amountUsd,
                note: 'تسوية تجريبية لبيانات العرض.',
              },
            },
          });
        }
      }
    }

    const [outstanding, settled] = await prisma.$transaction([
      prisma.translationCreditEntry.aggregate({
        where: { payeeId: user.id, status: 'OUTSTANDING' },
        _sum: { amountUsd: true },
        _count: true,
      }),
      prisma.translationCreditEntry.aggregate({
        where: { payeeId: user.id, status: 'SETTLED' },
        _sum: { amountUsd: true },
        _count: true,
      }),
    ]);
    console.log([
      user.displayName,
      user.email,
      `password=${person.password}`,
      `outstanding=$${round4(outstanding._sum.amountUsd ?? 0)} (${outstanding._count})`,
      `settled=$${round4(settled._sum.amountUsd ?? 0)} (${settled._count})`,
    ].join(' | '));
  }

  console.log('DEMO_CREDITS_SEED=PASS');
}

main()
  .catch((error) => {
    console.error('DEMO_CREDITS_SEED=FAIL', error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
