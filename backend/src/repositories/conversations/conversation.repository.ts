import type { MessageRole, Prisma } from '@prisma/client';
import { prisma } from '@/config';

export class ConversationRepository {

  
  static create(userId: string, title: string) {
    return prisma.conversation.create({ data: { userId, title } });
  }

  static findOwned(id: string, userId: string) {
    return prisma.conversation.findFirst({
      where: { id, userId, deletedAt: null },
      include: { messages: { orderBy: { createdAt: 'desc' }, take: 100 } },
    });
  }

  static list(userId: string, limit: number, cursor?: string) {
    return prisma.conversation.findMany({
      where: { userId, deletedAt: null },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      select: {
        id: true,
        title: true,
        status: true,
        summary: true,
        lastMessageAt: true,
        createdAt: true,
        updatedAt: true,
      },
    });
  }

  static archive(id: string, userId: string) {
    return prisma.conversation.updateMany({
      where: { id, userId, deletedAt: null },
      data: { status: 'ARCHIVED' },
    });
  }

  static softDelete(id: string, userId: string) {
    return prisma.conversation.updateMany({
      where: { id, userId, deletedAt: null },
      data: { deletedAt: new Date(), status: 'DELETED' },
    });
  }

  static addMessage(
    conversationId: string,
    role: MessageRole,
    content: string,
    extra: {
      sources?: Prisma.InputJsonValue;
      metadata?: Prisma.InputJsonValue;
      model?: string;
    } = {},
  ) {
    return prisma.$transaction(async (tx) => {
      const message = await tx.message.create({
        data: { conversationId, role, content, ...extra },
      });
      await tx.conversation.update({
        where: { id: conversationId },
        data: { lastMessageAt: message.createdAt },
      });

      return message;
    });
  }

  static updateSummary(id: string, summary: string) {
    return prisma.conversation.update({ where: { id }, data: { summary } });
  }

  static async getState(conversationId: string): Promise<unknown> {
    return (await prisma.conversationStateRecord.findUnique({ where: { conversationId }, select: { data: true } }))?.data ?? null;
  }

  static async getStateSnapshot(conversationId: string): Promise<{
    data: unknown;
    updatedAt: Date | null;
  }> {
    const record = await prisma.conversationStateRecord.findUnique({
      where: { conversationId },
      select: { data: true, updatedAt: true },
    });

    return record
      ? { data: record.data, updatedAt: record.updatedAt }
      : { data: null, updatedAt: null };
  }

  static saveState(conversationId: string, data: Prisma.InputJsonValue) {
    return prisma.conversationStateRecord.upsert({
      where: { conversationId },
      create: { conversationId, data },
      update: { data },
    });
  }

  static commitAssistantTurn(
    conversationId: string,
    expectedStateUpdatedAt: Date | null,
    state: Prisma.InputJsonValue,
    content: string,
    extra: {
      sources?: Prisma.InputJsonValue;
      metadata?: Prisma.InputJsonValue;
      model?: string;
    } = {},
  ) {
    return prisma.$transaction(async (tx) => {
      if (expectedStateUpdatedAt) {
        const updated = await tx.conversationStateRecord.updateMany({
          where: { conversationId, updatedAt: expectedStateUpdatedAt },
          data: { data: state },
        });
        if (updated.count !== 1)
          throw new Error('Conversation state changed during turn execution');
      } else {
        const existing = await tx.conversationStateRecord.findUnique({
          where: { conversationId },
          select: { conversationId: true },
        });
        if (existing) throw new Error('Conversation state was created during turn execution');
        await tx.conversationStateRecord.create({
          data: { conversationId, data: state },
        });
      }
      const message = await tx.message.create({
        data: { conversationId, role: 'ASSISTANT', content, ...extra },
      });
      await tx.conversation.update({
        where: { id: conversationId },
        data: { lastMessageAt: message.createdAt },
      });

      return message;
    });
  }
}
