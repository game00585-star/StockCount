import type {AuditUser, CountSession} from '../types';
import {openCloud,closeCloud,authenticate} from './supabaseSync';
let current:AuthUser|undefined;
export type AuthUser = Omit<AuditUser, 'password'>;

function withoutPassword(user: AuditUser): AuthUser {
  const {password: _password, ...safeUser} = user;
  return safeUser;
}

function normalize(value: unknown) {
  return String(value ?? '').trim();
}

function sameBranch(a: string, b: string) {
  return normalize(a).toLowerCase() === normalize(b).toLowerCase();
}

export function getCurrentUser(){return current}
export function logout(){
  closeCloud();
  current=undefined;
  localStorage.removeItem('audit-selected-session');
  window.dispatchEvent(new Event('audit-auth-changed'));
}
export async function login(username:string,password:string){
  await openCloud(username,password);
  current=withoutPassword({username:username.trim(),displayName:'ผู้ดูแล Supabase',password:'',role:'ADMIN',allowedBranches:['*'],isActive:true,createdAt:new Date(),updatedAt:new Date()});
  window.dispatchEvent(new Event('audit-auth-changed'));
  return current;
}
export async function verifyHistoryDeleteCredentials(username:string,password:string,_branchName:string){
  if(!current)throw Error('กรุณาเข้าสู่ระบบ');
  await authenticate(username,password);
  return current;
}
export function canAccessBranch(user: AuthUser | undefined, branchName: string) {
  if (!user) return false;
  if (user.role === 'ADMIN') return true;
  return user.allowedBranches.some(branch => branch === '*' || sameBranch(branch, branchName));
}

export function filterSessionsByUser<T extends Pick<CountSession, 'branchName'>>(sessions: T[], user: AuthUser | undefined) {
  return sessions.filter(session => canAccessBranch(user, session.branchName));
}

export function branchListText(user: AuthUser | undefined) {
  if (!user) return '';
  if (user.role === 'ADMIN' || user.allowedBranches.includes('*')) return 'ทุกสาขา';
  return user.allowedBranches.join(', ');
}
