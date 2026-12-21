import {join} from 'node:path';
import {expect, it} from 'vitest';
import {createApp} from '../../apps/server/src/app';
import {isolatedRoot} from '../isolation';

it('两个临时清单互不可见', async () => {
  const first = await isolatedRoot();
  try {
    const second = await isolatedRoot();
    try {
      expect(first.registry).not.toBe(second.registry);
      const appB = await createApp({registryRoot: second.registry});
      try {
        const appA = await createApp({registryRoot: first.registry});
        try {
          const {token} = (await appA.inject('/api/session')).json();
          const created = await appA.inject({
            method: 'POST', url: '/api/projects', headers: {'x-zhiye-session': token},
            payload: {name: '隔离测试', rootPath: join(first.root, 'project')},
          });
          expect(created.statusCode).toBe(200);
          expect((await appA.inject('/api/projects')).json()).toMatchObject([{projectId: created.json().projectId}]);
          expect((await appB.inject('/api/projects')).json()).toEqual([]);
        } finally {
          await appA.close();
        }
        expect((await appB.inject('/api/projects')).json()).toEqual([]);
      } finally {
        await appB.close();
      }
    } finally {
      await second.cleanup();
    }
  } finally {
    await first.cleanup();
  }
});
