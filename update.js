const axios = require('axios');
const fs = require('fs');
const path = require('path');

const SOURCE_URL = 'https://www.nse.in/api/ipo-current-issue';

function clean(value) {
  return String(value || '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
}

function parseIssueDate(value) {
  const text = clean(value);
  const namedMonth = text.match(/^(\d{1,2})[-/\s]([A-Za-z]{3,9})[-/\s](\d{4})/);
  if (namedMonth) {
    const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
    const month = months.indexOf(namedMonth[2].slice(0, 3).toLowerCase());
    if (month < 0) return null;
    return new Date(Date.UTC(Number(namedMonth[3]), month, Number(namedMonth[1])));
  }

  const numericDate = text.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (numericDate) {
    return new Date(Date.UTC(Number(numericDate[1]), Number(numericDate[2]) - 1, Number(numericDate[3])));
  }

  return null;
}

function formatIssueDate(date) {
  if (!date) return null;
  return new Intl.DateTimeFormat('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC'
  }).format(date);
}

function priceBandFor(value) {
  const values = clean(value).match(/\d[\d,]*(?:\.\d+)?/g) || [];
  const prices = values
    .map((price) => Number(price.replace(/,/g, '')))
    .filter(Number.isFinite);
  return prices.length
    ? [...new Set(prices)].map((price) => `₹${price}`).join(' – ')
    : 'TBA';
}

function statusFor(startDate, endDate, sourceStatus) {
  const indiaDate = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date());
  const today = new Date(`${indiaDate}T00:00:00.000Z`);

  if (startDate && today < startDate) return { value: 'upcoming', label: 'Upcoming', color: 'yellow' };
  if (endDate && today > endDate) return { value: 'closed', label: 'Closed', color: 'red' };
  if (startDate || /active/i.test(clean(sourceStatus))) {
    return { value: 'open', label: 'Open Now', color: 'green' };
  }
  if (/closed|listed/i.test(clean(sourceStatus))) {
    return { value: 'closed', label: 'Closed', color: 'red' };
  }
  return { value: 'upcoming', label: 'Upcoming', color: 'yellow' };
}

function parseIssues(records) {
  return records
    .filter((record) => ['sme', 'equity'].includes(clean(record.segment).toLowerCase()))
    .map((record) => {
      const name = clean(record.companyName);
      const startDate = parseIssueDate(record.issueStartDate || record.orderStartDate);
      const endDate = parseIssueDate(record.issueEndDate || record.orderEndDate);
      const status = statusFor(startDate, endDate, record.status);
      const dates = [formatIssueDate(startDate), formatIssueDate(endDate)].filter(Boolean).join(' to ') || 'TBA';

      return {
        id: name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''),
        name,
        category: clean(record.segment).toLowerCase() === 'sme' ? 'sme' : 'mainboard',
        status: status.value,
        statusLabel: status.label,
        statusColor: status.color,
        priceBand: priceBandFor(record.issuePrice),
        dates
      };
    })
    .filter((issue) => issue.name);
}

async function fetchIssues() {
  const response = await axios.get(SOURCE_URL, {
    headers: {
      'User-Agent': 'Mozilla/5.0',
      Referer: 'https://www.nse.in/market-data/all-upcoming-issues-ipo',
      Accept: 'application/json, text/plain, */*'
    },
    timeout: 30000
  });
  if (!Array.isArray(response.data)) throw new Error('The official issue feed returned an unexpected response.');
  return response.data;
}

async function scrapeIPOData() {
  try {
    console.log('Fetching public IPO issue data...');
    const ipos = parseIssues(await fetchIssues());
    if (!ipos.length) throw new Error('No public issue records found.');

    const statusWeight = { open: 1, upcoming: 2, closed: 3 };
    ipos.sort((a, b) => statusWeight[a.status] - statusWeight[b.status] || a.name.localeCompare(b.name));

    const publicDir = path.join(__dirname, 'public');
    if (!fs.existsSync(publicDir)) fs.mkdirSync(publicDir, { recursive: true });
    fs.writeFileSync(path.join(publicDir, 'data.json'), `${JSON.stringify(ipos, null, 2)}\n`);

    const mainCount = ipos.filter((ipo) => ipo.category === 'mainboard').length;
    const smeCount = ipos.filter((ipo) => ipo.category === 'sme').length;
    const openCount = ipos.filter((ipo) => ipo.status === 'open').length;
    const closedCount = ipos.filter((ipo) => ipo.status === 'closed').length;
    console.log(`Success! Parsed ${ipos.length} total IPOs.`);
    console.log(`Breakdown: ${mainCount} Mainboard | ${smeCount} SME`);
    console.log(`Status: ${openCount} Open Now | ${closedCount} Closed`);
  } catch (error) {
    console.error(`Error updating data: ${error.stack || error.message}`);
    process.exitCode = 1;
  }
}

scrapeIPOData();
