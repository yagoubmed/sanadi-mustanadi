import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Document, Visibility } from '@prisma/client';
import { PrismaService } from './prisma.service';
import { AuthUser } from './current-user.decorator';

export type DocumentAction =
  | 'read'
  | 'downloadOriginal'
  | 'downloadTranslations'
  | 'translate'
  | 'correct'
  | 'manage';

@Injectable()
export class DocumentAccessService {
  constructor(private readonly prisma: PrismaService) {}

  async findDocument(id: string): Promise<Document> {
    const doc = await this.prisma.document.findUnique({ where: { id } });
    if (!doc) throw new NotFoundException('Document not found');
    return doc;
  }

  async can(user: AuthUser | undefined, document: Document, action: DocumentAction): Promise<boolean> {
    if (user?.role === 'ADMIN') return true;
    if (document.underCopyrightReview && action !== 'manage') return false;

    const grant = user
      ? await this.prisma.documentPermission.findUnique({
          where: { documentId_userId: { documentId: document.id, userId: user.id } },
        })
      : null;

    if (grant && action !== 'manage') {
      const map: Record<Exclude<DocumentAction, 'manage'>, boolean> = {
        read: grant.canRead,
        downloadOriginal: grant.canDownloadOriginal,
        downloadTranslations: grant.canDownloadTranslations,
        translate: grant.canTranslate,
        correct: grant.canCorrect,
      };
      return map[action];
    }

    if (document.ownerId === user?.id) return true;

    // A manual translation request deliberately opens the document to
    // translators: they need to read the source paragraphs, evaluate the
    // current translation and edit it in the manual workspace. Access remains
    // available after completion so the manual translation stays reviewable.
    // A document that already contains a current human paragraph is also an
    // in-progress manual translation even when no request row exists, so the
    // incomplete-manual queue stays actionable for translators.
    if (
      user &&
      (action === 'read' || action === 'correct' || action === 'translate') &&
      user.permissions.includes('translation:correct')
    ) {
      const manualRequest = await this.prisma.manualTranslationRequest.findFirst({
        where: { documentId: document.id },
        select: { id: true },
      });
      if (manualRequest) return true;
      const humanWork = await this.prisma.translation.findFirst({
        where: {
          documentId: document.id,
          currentVersion: { is: { origin: 'HUMAN', translatedText: { not: '' } } },
        },
        select: { id: true },
      });
      if (humanWork) return true;
    }

    const isPublicish = document.visibility === Visibility.PUBLIC || document.visibility === Visibility.UNLISTED;
    if (!isPublicish) return false;

    switch (action) {
      case 'read':
        return document.allowOnlineRead;
      case 'downloadOriginal':
        return document.allowDownloadOriginal;
      case 'downloadTranslations':
        return document.allowDownloadTranslations;
      case 'translate':
        return false;
      case 'correct':
        return document.allowCommunityCorrections && Boolean(user);
      default:
        return false;
    }
  }

  async assert(user: AuthUser | undefined, documentId: string, action: DocumentAction): Promise<Document> {
    const doc = await this.findDocument(documentId);
    if (!(await this.can(user, doc, action))) {
      throw new ForbiddenException(`Not permitted to ${action} this document`);
    }
    return doc;
  }
}
