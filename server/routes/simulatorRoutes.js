import express from 'express';

export function createSimulatorRouter({ simulator }) {
  const router = express.Router();

  router.get('/simulator/status', (req, res) => {
    res.json({ status: 'OK', simulation: simulator.getStatus() });
  });

  router.post('/simulator/start', async (req, res) => {
    const { dataset, speed = 1, startAt = 'beginning' } = req.body || {};
    if (!['1st_test', '2nd_test', '3rd_test'].includes(dataset)) {
      return res.status(400).json({ error: 'dataset must be 1st_test, 2nd_test, or 3rd_test' });
    }
    if (![1, 10, 100].includes(Number(speed))) return res.status(400).json({ error: 'speed must be 1, 10, or 100' });
    if (!['beginning', 'latest'].includes(startAt)) return res.status(400).json({ error: 'startAt must be beginning or latest' });
    try {
      const simulation = await simulator.start({ dataset, speed: Number(speed), startAt });
      res.status(202).json({ status: 'OK', simulation });
    } catch (error) {
      if (error.code === 'SIMULATOR_ALREADY_ACTIVE') return res.status(409).json({ error: error.message });
      if (error.code === 'INVALID_DATASET' || error.code === 'INVALID_SPEED' || error.code === 'INVALID_START_POSITION') {
        return res.status(400).json({ error: error.message });
      }
      console.error('IMS simulator failed to start:', error.message);
      res.status(503).json({ error: 'IMS simulator dataset unavailable' });
    }
  });

  router.post('/simulator/stop', (req, res) => {
    res.json({ status: 'OK', simulation: simulator.stop() });
  });

  return router;
}
