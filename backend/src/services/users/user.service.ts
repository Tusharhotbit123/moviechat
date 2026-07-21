import type { UpdateUserDto } from '@/dto/users';
import { NotFoundException } from '@/exceptions';
import { UserRepository } from '@/repositories/users';

export class UserService {
  static async profile(id: string) {
    const user = await UserRepository.findProfile(id);
    if (!user) throw new NotFoundException('User not found');

    return { ...user, roles: user.roles.map((r) => r.role.name) };
  }

  static update(id: string, data: UpdateUserDto) {
    return UserRepository.update(id, data);
  }

  static sessions(id: string) {
    return UserRepository.sessions(id);
  }
}
