import { NotFoundException } from '@/exceptions';
import { ConversationRepository } from '@/repositories/conversations';

export class ConversationService {
  static create(userId: string, title: string) {
    return ConversationRepository.create(userId, title);
  }

  static async get(id: string, userId: string) {
    const item = await ConversationRepository.findOwned(id, userId);
    if (!item) throw new NotFoundException('Conversation not found');

    return item;
  }

  static async list(userId: string, limit: number, cursor?: string) {
    const rows = await ConversationRepository.list(userId, limit, cursor);
    const hasMore = rows.length > limit;
    const items = hasMore ? rows.slice(0, limit) : rows;

    return { items, nextCursor: hasMore ? (items.at(-1)?.id ?? null) : null };
  }

  static async archive(id: string, userId: string) {
    if (!(await ConversationRepository.archive(id, userId)).count)
      throw new NotFoundException('Conversation not found');
  }

  static async remove(id: string, userId: string) {
    if (!(await ConversationRepository.softDelete(id, userId)).count)
      throw new NotFoundException('Conversation not found');
  }
}
