import express from 'express';
import cors from 'cors';
import { config } from './config';
import { connectDb } from './db';
import { TaskScheduler } from './scheduler';
import { createApiRouter } from './routes';
import path from 'path';

const app = express();
let scheduler: TaskScheduler;

app.use(cors());
app.use(express.json());

async function start() {
  try {
    await connectDb();

    scheduler = new TaskScheduler();
    scheduler.start();

    app.use('/api', createApiRouter(scheduler));

    const frontendDist = path.join(__dirname, '../frontend/dist');
    app.use(express.static(frontendDist));

    app.get('*', (_req, res) => {
      res.sendFile(path.join(frontendDist, 'index.html'));
    });

    app.listen(config.port, () => {
      console.log(`[Server] Running on http://localhost:${config.port}`);
      console.log(`[Server] Node ID: ${config.nodeId}`);
    });

    process.on('SIGTERM', shutdown);
    process.on('SIGINT', shutdown);
  } catch (error) {
    console.error('Failed to start server:', error);
    process.exit(1);
  }
}

function shutdown() {
  console.log('Shutting down...');
  if (scheduler) {
    scheduler.stop();
  }
  process.exit(0);
}

start();
