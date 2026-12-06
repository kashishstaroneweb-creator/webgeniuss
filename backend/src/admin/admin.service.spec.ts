import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { ObjectId } from 'mongodb';
import { AdminService } from './admin.service';
import { RoleName } from '../entities/role.entity';

describe('Admin user actions', () => {
  const userId = new ObjectId().toHexString();
  const adminId = new ObjectId().toHexString();
  let service: AdminService;
  let users: any;
  let ledger: any;
  let roles: any;

  beforeEach(() => {
    users = {
      findOne: jest.fn().mockResolvedValue({ id: new ObjectId(userId), creditsBalance: 20, creditsUsed: 7, roleId: new ObjectId().toHexString() }),
      save: jest.fn().mockImplementation(async (user) => user),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    roles = { findOne: jest.fn().mockResolvedValue({ name: RoleName.USER }) };
    ledger = { create: jest.fn((row) => row), save: jest.fn(async (row) => row) };
    service = new AdminService(users, roles, {} as any, {} as any, ledger, {} as any, {} as any);
  });

  it.each([10, -10])('adjusts credits by %s and records the balance and actor', async (amount) => {
    const result = await service.adjustCredits(userId, { amount, reason: 'Support adjustment' }, adminId);
    expect(result.user.creditsBalance).toBe(20 + amount);
    expect(result.user.creditsUsed).toBe(7);
    expect(ledger.save).toHaveBeenCalledWith(expect.objectContaining({ amount, balanceBefore: 20, balanceAfter: 20 + amount, createdBy: adminId }));
  });

  it.each([0, NaN, Infinity, 100001, -21])('rejects invalid or excessive adjustment %s', async (amount) => {
    await expect(service.adjustCredits(userId, { amount, reason: 'Support' }, adminId)).rejects.toBeInstanceOf(BadRequestException);
    expect(users.save).not.toHaveBeenCalled();
    expect(ledger.save).not.toHaveBeenCalled();
  });

  it('deletes a regular user', async () => {
    await expect(service.deleteUser(userId, adminId)).resolves.toEqual({ success: true });
    expect(users.delete).toHaveBeenCalledWith({ _id: new ObjectId(userId) });
  });

  it('rejects self-deletion', async () => {
    await expect(service.deleteUser(adminId, adminId)).rejects.toBeInstanceOf(ForbiddenException);
    expect(users.delete).not.toHaveBeenCalled();
  });

  it.each([RoleName.ADMIN, RoleName.SUPERADMIN])('protects %s accounts', async (name) => {
    roles.findOne.mockResolvedValue({ name });
    await expect(service.deleteUser(userId, adminId)).rejects.toBeInstanceOf(ForbiddenException);
    expect(users.delete).not.toHaveBeenCalled();
  });

  it('reports missing users', async () => {
    users.findOne.mockResolvedValue(null);
    await expect(service.deleteUser(userId, adminId)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('refuses deletion when the target role cannot be verified', async () => {
    roles.findOne.mockResolvedValue(null);
    await expect(service.deleteUser(userId, adminId)).rejects.toBeInstanceOf(ForbiddenException);
    expect(users.delete).not.toHaveBeenCalled();
  });

  it('rejects invalid user IDs', async () => {
    await expect(service.deleteUser('invalid', adminId)).rejects.toBeInstanceOf(BadRequestException);
    expect(users.delete).not.toHaveBeenCalled();
  });
});
