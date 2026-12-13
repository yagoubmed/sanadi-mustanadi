import * as fs from 'node:fs';
import * as path from 'node:path';
import { PrismaClient, RoleName } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { PERMISSIONS, ROLE_PERMISSIONS } from './seed-permissions';

for (const file of [path.resolve(process.cwd(), '.env'), path.resolve(process.cwd(), '..', '..', '.env')]) {
  if (!fs.existsSync(file)) continue;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq < 0) continue;
    const key = trimmed.slice(0, eq).trim();
    if (process.env[key] === undefined) process.env[key] = trimmed.slice(eq + 1).trim().replace(/^['"]|['"]$/g, '');
  }
}

const prisma = new PrismaClient();

const LANGUAGES = [
  { code: 'ar', nameAr: 'العربية', nameEn: 'Arabic', nameFr: 'Arabe', direction: 'rtl' },
  { code: 'en', nameAr: 'الإنجليزية', nameEn: 'English', nameFr: 'Anglais', direction: 'ltr' },
  { code: 'fr', nameAr: 'الفرنسية', nameEn: 'French', nameFr: 'Français', direction: 'ltr' },
  { code: 'es', nameAr: 'الإسبانية', nameEn: 'Spanish', nameFr: 'Espagnol', direction: 'ltr' },
  { code: 'de', nameAr: 'الألمانية', nameEn: 'German', nameFr: 'Allemand', direction: 'ltr' },
  { code: 'it', nameAr: 'الإيطالية', nameEn: 'Italian', nameFr: 'Italien', direction: 'ltr' },
  { code: 'pt', nameAr: 'البرتغالية', nameEn: 'Portuguese', nameFr: 'Portugais', direction: 'ltr' },
  { code: 'zh', nameAr: 'الصينية', nameEn: 'Chinese', nameFr: 'Chinois', direction: 'ltr' },
  { code: 'ja', nameAr: 'اليابانية', nameEn: 'Japanese', nameFr: 'Japonais', direction: 'ltr' },
  { code: 'ru', nameAr: 'الروسية', nameEn: 'Russian', nameFr: 'Russe', direction: 'ltr' },
  { code: 'tr', nameAr: 'التركية', nameEn: 'Turkish', nameFr: 'Turc', direction: 'ltr' },
];

const CATEGORIES = [
  { slug: 'books', nameAr: 'الكتب', nameEn: 'Books', nameFr: 'Livres' },
  { slug: 'scientific-articles', nameAr: 'المقالات العلمية', nameEn: 'Scientific Articles', nameFr: 'Articles scientifiques' },
  { slug: 'research-papers', nameAr: 'أوراق بحثية', nameEn: 'Research Papers', nameFr: 'Articles de recherche' },
  { slug: 'theses', nameAr: 'رسائل أكاديمية', nameEn: 'Academic Theses', nameFr: 'Thèses académiques' },
  { slug: 'technical-docs', nameAr: 'وثائق تقنية', nameEn: 'Technical Documentation', nameFr: 'Documentation technique' },
  { slug: 'educational', nameAr: 'مواد تعليمية', nameEn: 'Educational Resources', nameFr: 'Ressources pédagogiques' },
  { slug: 'reports', nameAr: 'تقارير', nameEn: 'Reports', nameFr: 'Rapports' },
  { slug: 'manuals', nameAr: 'أدلة', nameEn: 'Manuals', nameFr: 'Manuels' },
  { slug: 'other', nameAr: 'أخرى', nameEn: 'Other Documents', nameFr: 'Autres documents' },
];

async function main(): Promise<void> {
  const roleMap = new Map<RoleName, string>();
  for (const name of Object.values(RoleName)) {
    const role = await prisma.role.upsert({
      where: { name },
      update: {},
      create: { name, description: `${name} role` },
    });
    roleMap.set(name, role.id);
  }

  for (const key of Object.values(PERMISSIONS)) {
    await prisma.permission.upsert({ where: { key }, update: {}, create: { key } });
  }
  for (const name of Object.values(RoleName)) {
    const roleId = roleMap.get(name)!;
    for (const key of ROLE_PERMISSIONS[name]) {
      const permission = await prisma.permission.findUniqueOrThrow({ where: { key } });
      await prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId, permissionId: permission.id } },
        update: {},
        create: { roleId, permissionId: permission.id },
      });
    }
  }

  for (const language of LANGUAGES) {
    await prisma.language.upsert({ where: { code: language.code }, update: language, create: language });
  }
  for (const category of CATEGORIES) {
    await prisma.documentCategory.upsert({
      where: { slug: category.slug },
      update: category,
      create: category,
    });
  }

  const providers = [
    { code: 'openai', displayName: 'OpenAI' },
    { code: 'deepseek', displayName: 'DeepSeek' },
    { code: 'anthropic', displayName: 'Anthropic Claude' },
    { code: 'gemini', displayName: 'Google Gemini' },
    { code: 'dev-mock', displayName: 'Development Mock (not real AI)' },
  ];
  for (const provider of providers) {
    const isEnabled = provider.code === 'dev-mock'
      || (provider.code === 'openai' && Boolean(process.env.OPENAI_API_KEY))
      || (provider.code === 'deepseek' && Boolean(process.env.DEEPSEEK_API_KEY))
      || (provider.code === 'anthropic' && Boolean(process.env.ANTHROPIC_API_KEY))
      || (provider.code === 'gemini' && Boolean(process.env.GEMINI_API_KEY));
    const record = await prisma.aIProvider.upsert({
      where: { code: provider.code },
      update: { isEnabled },
      create: { ...provider, isEnabled },
    });
    const models = provider.code === 'dev-mock'
      ? [{ code: 'mock-v1', displayName: 'Deterministic development mock' }]
      : provider.code === 'openai'
        ? [
            { code: 'default', displayName: 'Default model' },
            { code: process.env.OPENAI_MODEL || 'gpt-4o-mini', displayName: process.env.OPENAI_MODEL || 'gpt-4o-mini' },
          ]
        : provider.code === 'gemini'
          ? [{ code: process.env.GEMINI_MODEL || 'gemini-3.1-flash-lite', displayName: process.env.GEMINI_MODEL || 'gemini-3.1-flash-lite' }]
          : provider.code === 'deepseek'
            ? [{ code: process.env.DEEPSEEK_MODEL || 'deepseek-flash', displayName: process.env.DEEPSEEK_MODEL || 'deepseek-flash' }]
            : [{ code: 'default', displayName: 'Default model' }];
    for (const model of models) {
      await prisma.aIModel.upsert({
        where: { providerId_code: { providerId: record.id, code: model.code } },
        update: { displayName: model.displayName },
        create: { ...model, providerId: record.id },
      });
    }
  }

  const count = await prisma.approvalPolicy.count();
  if (count === 0) {
    await prisma.approvalPolicy.create({
      data: {
        name: 'Default approval policy',
        minReviewers: 5,
        minAverageScore: 4.5,
        blockOnCriticalReports: true,
        blockOnSuspiciousVoting: true,
        isDefault: true,
      },
    });
  }

  const seedUsers = [
    { email: 'admin@sanadi.local', password: 'Admin12345!', displayName: 'Sanadi Administrator', role: RoleName.ADMIN },
    { email: 'reviewer@sanadi.local', password: 'Reviewer12345!', displayName: 'Translation Reviewer', role: RoleName.TRANSLATOR },
    { email: 'user@sanadi.local', password: 'User12345!', displayName: 'Demo Reader', role: RoleName.USER },
  ];
  for (const seed of seedUsers) {
    await prisma.user.upsert({
      where: { email: seed.email },
      update: { passwordHash: await bcrypt.hash(seed.password, 12), roleId: roleMap.get(seed.role)! },
      create: {
        email: seed.email,
        passwordHash: await bcrypt.hash(seed.password, 12),
        displayName: seed.displayName,
        roleId: roleMap.get(seed.role)!,
        emailVerified: true,
      },
    });
  }
}

void main()
  .then(async () => { await prisma.$disconnect(); console.log('Seed completed'); })
  .catch(async (error) => {
    console.error(error);
    await prisma.$disconnect();
    process.exit(1);
  });
