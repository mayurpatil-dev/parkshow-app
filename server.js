const express = require('express');

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '10kb' }));
app.use(express.static(__dirname));

app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    service: 'ParkShow API'
  });
});

// Vercel serverless entry point. For local testing, run `npm start`.
if (require.main === module) {
  const port = Number(process.env.PORT || 3000);
  app.listen(port, () => console.log(`ParkShow server running at http://localhost:${port}`));
}

module.exports = app;
