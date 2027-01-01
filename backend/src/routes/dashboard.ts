import express from 'express';
import db from '../lib/db';
import { auth, isAdmin } from '../middleware/auth';

const router = express.Router();

router.get('/stats', auth, async (req, res) => {
  try {
    const [totalStudents, booksAggr] = await Promise.all([
      db.student.count(),
      db.book.aggregate({
        where: {
          isbn: { not: { startsWith: 'ARCHIVED-' } }
        },
        _sum: {
          quantity: true,
          availableCopies: true
        }
      })
    ]);
    
    const totalCopies = booksAggr._sum.quantity || 0;
    const availableCopies = booksAggr._sum.availableCopies || 0;
    const issuedCopies = totalCopies - availableCopies;

    res.json({
      totalBooks: totalCopies,
      totalStudents,
      issuedBooks: issuedCopies,
      availableBooks: availableCopies
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/logins', auth, isAdmin, async (req, res) => {
  try {
    const { limit } = req.query;
    const take = limit && limit !== 'all' ? parseInt(limit as string, 10) : undefined;

    const logins = await db.loginHistory.findMany({
      orderBy: { loginTime: 'desc' },
      ...(take ? { take } : {})
    });
    res.json(logins);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/analytics', auth, async (req, res) => {
  try {
    const { startDate, endDate } = req.query;
    
    // Build date filter
    const dateFilter: any = {};
    if (startDate || endDate) {
      dateFilter.issueDate = {};
      if (startDate) dateFilter.issueDate.gte = new Date(startDate as string);
      if (endDate) {
        const end = new Date(endDate as string);
        end.setHours(23, 59, 59, 999);
        dateFilter.issueDate.lte = end;
      }
    }

    // Run top readers & popular books aggregations in parallel (half the latency)
    const [readersGroup, booksGroup] = await Promise.all([
      db.issuedBook.groupBy({
        by: ['studentId'],
        _count: { studentId: true },
        where: { studentId: { not: null }, ...dateFilter },
        orderBy: { _count: { studentId: 'desc' } }
      }),
      db.issuedBook.groupBy({
        by: ['bookId'],
        _count: { bookId: true },
        where: { ...dateFilter },
        orderBy: { _count: { bookId: 'desc' } },
        take: 20
      })
    ]);

    const studentIds = readersGroup.map(g => g.studentId as number);
    const bookIds = booksGroup.map(g => g.bookId);

    const [students, books] = await Promise.all([
      studentIds.length > 0
        ? db.student.findMany({
            where: { id: { in: studentIds } },
            select: { id: true, name: true, studentId: true }
          })
        : Promise.resolve([]),
      bookIds.length > 0
        ? db.book.findMany({
            where: { id: { in: bookIds } },
            select: { id: true, title: true }
          })
        : Promise.resolve([])
    ]);

    const studentMap = new Map(students.map(s => [s.id, s]));
    const topReaders = readersGroup.map(g => {
      const student = studentMap.get(g.studentId as number);
      return {
        name: student?.name || 'Unknown',
        studentId: student?.studentId || 'N/A',
        count: g._count.studentId
      };
    });

    const bookMap = new Map(books.map(b => [b.id, b]));
    const popularBooks = booksGroup.map(g => {
      const book = bookMap.get(g.bookId);
      return {
        title: book?.title || 'Unknown',
        count: g._count.bookId
      };
    });

    res.json({ topReaders, popularBooks });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
