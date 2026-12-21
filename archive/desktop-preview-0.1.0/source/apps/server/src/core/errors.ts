export class AppError extends Error {
  constructor(public statusCode:number, public code:string, message:string, public details?:unknown){super(message);}
}
export function requireValue<T>(value:T|null|undefined,message='未找到此项目中的记录'):T { if(value==null)throw new AppError(404,'NOT_FOUND',message);return value; }
