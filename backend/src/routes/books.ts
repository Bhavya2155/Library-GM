import express from 'express';
import prisma from '../lib/db';
import { auth, isAdmin } from '../middleware/auth';

const router = express.Router();
router.use(auth);

const normalizeIsbn = (raw: string): string => {
  const trimmed = String(raw || '').trim();
  if (!trimmed || trimmed.startsWith('CUSTOM-')) return trimmed;
  const hyphenMatch = trimmed.match(/^([A-Za-z]+)-(\d+)$/);
  if (hyphenMatch) return `${hyphenMatch[1].toUpperCase()}-${hyphenMatch[2]}`;
  const noHyphenMatch = trimmed.match(/^([A-Za-z]+)(\d+)$/);
  if (noHyphenMatch) return `${noHyphenMatch[1].toUpperCase()}-${noHyphenMatch[2]}`;
  return trimmed;
};

router.get('/isbn-prefixes', async (req, res) => {
  try {
    const books = await prisma.book.findMany({
      where: {
        isbn: { not: { startsWith: 'CUSTOM-' } }
      },
      select: { isbn: true }
    });

    const prefixMap = new Map<string, { maxNumber: number; count: number; numbers: Set<number> }>();
    for (const b of books) {
      const isbn = String(b.isbn || '').trim();
      const match = isbn.match(/^([A-Za-z]+)-(\d+)$/);
      if (match) {
        const prefix = `${match[1].toUpperCase()}-`;
        const num = parseInt(match[2], 10);
        const existing = prefixMap.get(prefix);
        if (existing) {
          existing.count += 1;
          if (!isNaN(num) && num > 0) {
            existing.numbers.add(num);
            if (num > existing.maxNumber) existing.maxNumber = num;
          }
        } else {
          const numbers = new Set<number>();
          if (!isNaN(num) && num > 0) numbers.add(num);
          prefixMap.set(prefix, { maxNumber: !isNaN(num) && num > 0 ? num : 0, count: 1, numbers });
        }
      }
    }

    const MAX_VACANT_SCAN = 5000;
    const result = Array.from(prefixMap.entries())
      .map(([prefix, stats]) => {
        const vacantNumbers: number[] = [];
        let vacantCount = 0;
        const limit = Math.min(stats.maxNumber, MAX_VACANT_SCAN);
        for (let i = 1; i < limit; i++) {
          if (!stats.numbers.has(i)) {
            vacantCount += 1;
            if (vacantNumbers.length < 500) vacantNumbers.push(i);
          }
        }
        return {
          prefix,
          maxNumber: stats.maxNumber,
          nextNumber: stats.maxNumber + 1,
          count: stats.count,
          vacantCount,
          vacantNumbers
        };
      })
      .sort((a, b) => a.prefix.localeCompare(b.prefix));

    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/', async (req, res) => {
  try {
    const { search, category, language, sortBy, sortOrder } = req.query;
    let whereClause: any = {
      isbn: { not: { startsWith: 'CUSTOM-' } }
    };
    
    if (search) {
      // Remove punctuation and split by whitespace
      const searchTerms = String(search).replace(/[.,]/g, ' ').trim().split(/\s+/);
      if (searchTerms.length > 0 && searchTerms[0] !== '') {
        whereClause.AND = searchTerms.map(term => ({
          OR: [
            { title: { contains: term } },
            { author: { contains: term } },
            { isbn: { contains: term } },
          ]
        }));
      }
    }
    
    if (category && category !== 'All') {
      whereClause.category = { contains: String(category) };
    }
    
    if (language && language !== 'All') {
      whereClause.language = { contains: String(language) };
    }

    let orderByClause: any = { createdAt: 'desc' };
    if (sortBy) {
      const order = sortOrder === 'asc' ? 'asc' : 'desc';
      orderByClause = { [String(sortBy)]: order };
    }

    const books = await prisma.book.findMany({
      where: whereClause,
      orderBy: orderByClause
    });
    
    res.json(books.map(b => ({ ...b, _id: b.id })));
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/', isAdmin, async (req, res) => {
  try {
    const { title, author, isbn, category, language, quantity } = req.body;
    const normalizedIsbn = normalizeIsbn(isbn);
    const book = await prisma.book.create({
      data: {
        title, author, isbn: normalizedIsbn, category, language: language || 'English', quantity: parseInt(quantity), availableCopies: parseInt(quantity)
      }
    });
    res.status(201).json({ ...book, _id: book.id });
  } catch (err: any) {
    if (err.code === 'P2002') return res.status(400).json({ error: 'ISBN already exists' });
    res.status(400).json({ error: err.message });
  }
});

router.put('/:id', isAdmin, async (req, res) => {
  try {
    const { title, author, isbn, category, language, quantity } = req.body;
    const bookId = parseInt(req.params.id);
    const book = await prisma.book.findUnique({ where: { id: bookId } });
    
    if (!book) return res.status(404).json({ error: "Not found" });
    
    const qtyDiff = parseInt(quantity) - book.quantity;
    const normalizedIsbn = normalizeIsbn(isbn);
    
    const updated = await prisma.book.update({
      where: { id: bookId },
      data: {
        title, author, isbn: normalizedIsbn, category, language: language || 'English',
        quantity: parseInt(quantity),
        availableCopies: book.availableCopies + qtyDiff
      }
    });
    res.json({ ...updated, _id: updated.id });
  } catch (err: any) {
    if (err.code === 'P2002') return res.status(400).json({ error: 'ISBN already exists' });
    res.status(400).json({ error: err.message });
  }
});

router.delete('/:id', isAdmin, async (req, res) => {
  try {
    await prisma.book.delete({ where: { id: parseInt(req.params.id) } });
    res.json({ message: 'Deleted' });
  } catch (err: any) {
    if (err.code === 'P2003') {
      return res.status(400).json({ error: 'Cannot delete: Book has circulation records.' });
    }
    res.status(500).json({ error: err.message });
  }
});

export default router;
