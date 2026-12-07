import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { catchError, concatMap } from 'rxjs';
import { AdminActivityService } from './admin-activity.service';

@Injectable()
export class AdminActivityInterceptor implements NestInterceptor {
  constructor(private readonly activity: AdminActivityService) {}
  async intercept(context: ExecutionContext, next: CallHandler) {
    const request = context.switchToHttp().getRequest();
    if (!['POST', 'PATCH', 'DELETE'].includes(request.method)) return next.handle();
    // A durable pending entry is required before allowing a mutation to run.
    const entry = await this.activity.start(request);
    return next.handle().pipe(
      concatMap(async (result) => {
        await this.activity.finish(entry, 'success', context.switchToHttp().getResponse().statusCode, result);
        return result;
      }),
      catchError((error) => this.activity.finish(entry, 'failed', error.getStatus?.() || error.status || 500)
        .then(() => { throw error; })),
    );
  }
}
