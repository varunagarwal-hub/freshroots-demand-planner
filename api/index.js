// Vercel entry point: every /api/... request is handled by the same app as on your own computer.
const { getApp } = require('../src/server');

module.exports = async (req, res) => {
  try {
    const app = await getApp();
    return app(req, res);
  } catch (e) {
    console.error(e);
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: 'The app could not start: ' + e.message }));
  }
};
