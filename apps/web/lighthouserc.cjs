const url = process.env.E2E_BASE_URL || 'http://127.0.0.1:4173';
if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname)) {
  throw new Error('Run Lighthouse against a local app using synthetic data.');
}
module.exports = {
  ci: {
    collect: { url: [url], numberOfRuns: 2, settings: { onlyCategories: ['accessibility', 'performance', 'best-practices'], chromeFlags: ['--disable-dev-shm-usage'] } },
    assert: { assertions: { 'categories:accessibility': ['error', { minScore: 1 }], 'categories:performance': ['warn', { minScore: 0.8 }], 'categories:best-practices': ['warn', { minScore: 0.9 }] } },
    upload: { target: 'filesystem', outputDir: './test-results/lighthouse' }
  }
};
