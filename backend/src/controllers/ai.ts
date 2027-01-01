import { Request, Response } from 'express';
import { GoogleGenerativeAI } from '@google/generative-ai';
import jwt from 'jsonwebtoken';
import { libraryTools } from '../lib/aiTools';
import prisma from '../lib/db';

const executeTool = async (call: any, user: any) => {
  const name = call.name;
  const args = call.args;

  try {
    switch (name) {
      case 'search_books':
        if (args.query) {
           return await prisma.book.findMany({
             where: {
               isbn: { not: { startsWith: 'ARCHIVED-' } },
               OR: [
                 { title: { contains: args.query } },
                 { author: { contains: args.query } },
                 { category: { contains: args.query } }
               ]
             },
             select: {
               id: true,
               title: true,
               author: true,
               category: true,
               quantity: true,
               availableCopies: true
             },
             take: 10
           });
        }
        return await prisma.book.findMany({
          where: { isbn: { not: { startsWith: 'ARCHIVED-' } } },
          select: {
            id: true,
            title: true,
            author: true,
            category: true,
            quantity: true,
            availableCopies: true
          },
          take: 10
        });

      case 'check_book_availability':
        return await prisma.book.findMany({
          where: {
            isbn: { not: { startsWith: 'ARCHIVED-' } },
            title: { contains: args.title }
          },
          select: { title: true, quantity: true, availableCopies: true, category: true, author: true }
        });

      case 'get_student_info':
        // Sensitive PII: only authorized staff/admin accounts can inspect student records
        if (!user || !['admin', 'coordinator', 'senior_leader', 'leader'].includes(user.role)) {
          return { error: 'Access denied: Looking up student personal records is restricted to logged-in library staff.' };
        }
        return await prisma.student.findMany({
          where: {
            OR: [
              { name: { contains: args.query } },
              { studentId: { contains: args.query } },
              { email: { contains: args.query } }
            ]
          },
          select: {
            id: true,
            name: true,
            studentId: true,
            grade: true,
            section: true
          },
          take: 5
        });

      case 'get_issued_books':
        // Circulation data: only authorized staff/admin accounts can inspect who has issued books
        if (!user || !['admin', 'coordinator', 'senior_leader', 'leader'].includes(user.role)) {
          return { error: 'Access denied: Circulation book records are restricted to logged-in library staff.' };
        }
        const whereClause: any = { status: 'issued' };
        if (args.studentId) whereClause.student = { studentId: args.studentId };
        if (args.overdueOnly) whereClause.dueDate = { lt: new Date() };
        return await prisma.issuedBook.findMany({
          where: whereClause,
          include: {
            book: { select: { title: true, author: true, category: true } },
            student: { select: { name: true, studentId: true, grade: true, section: true } }
          },
          take: 10
        });

      case 'get_library_stats':
        const [totalBooks, activeStudents, issuedBooks] = await Promise.all([
          prisma.book.count({ where: { isbn: { not: { startsWith: 'ARCHIVED-' } } } }),
          prisma.student.count(),
          prisma.issuedBook.count({ where: { status: 'issued' } })
        ]);
        return { totalBooks, activeStudents, issuedBooks };

      default:
        return { error: `Tool ${name} not found` };
    }
  } catch (error: any) {
    return { error: error.message };
  }
};

export const chatWithAI = async (req: Request, res: Response) => {
  try {
    const { message, messages } = req.body;
    
    // Extract user auth token if present
    let user: any = null;
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.split(' ')[1];
      try {
        user = jwt.verify(token, process.env.JWT_SECRET || 'secret');
      } catch (err) {
        // Invalid or expired token: treat as guest
        user = null;
      }
    }

    // Fallback to message if messages array is not provided
    const userMessage = message || (messages && messages.length > 0 ? messages[messages.length - 1].content : '');

    if (!userMessage) {
      return res.status(400).json({ error: 'Message is required' });
    }

    if (!process.env.GEMINI_API_KEY) {
      return res.status(500).json({ error: 'Gemini API key is not configured.' });
    }

    const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
    const model = genAI.getGenerativeModel({ 
      model: "gemini-3.5-flash-lite",
      tools: [{ functionDeclarations: libraryTools }]
    });

    const systemPrompt = `You are a helpful AI assistant for the Gnan Mandir Library Portal. Keep your answers relatively short and helpful. You have access to the library database via tools. If the user asks a question about books, students, or stats, USE THE TOOLS to look up the real data before answering. Do not guess information. IMPORTANT: Do NOT use any markdown formatting like **bold** or *italics*. Output plain text only because the frontend cannot render markdown.`;

    // Format history if provided
    let history = [];
    if (messages && messages.length > 1) {
       history = messages.slice(0, -1).map((msg: any) => ({
         role: msg.role === 'assistant' ? 'model' : 'user',
         parts: [{ text: msg.content }]
       }));
    }

    let contents: any[] = [
      { role: 'user', parts: [{ text: systemPrompt }] },
      { role: 'model', parts: [{ text: 'Understood.' }] },
      ...history,
      { role: 'user', parts: [{ text: userMessage }] }
    ];

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    let result = await model.generateContentStream({ contents });

    // Loop to handle potential function calls
    while (true) {
      let functionCallFound = false;
      let functionCallsToExecute: any[] = [];
      let modelParts: any[] = [];

      for await (const chunk of result.stream) {
        if (chunk.candidates && chunk.candidates.length > 0 && chunk.candidates[0].content) {
            modelParts.push(...chunk.candidates[0].content.parts);
        }

        const calls = chunk.functionCalls();
        if (calls && calls.length > 0) {
          functionCallFound = true;
          functionCallsToExecute.push(...calls);
        } else {
           try {
             const text = chunk.text();
             if (text) {
               res.write(`data: ${JSON.stringify({ text })}\n\n`);
             }
           } catch (e) {
             // chunk.text() throws if it's a function call without text. Ignore.
           }
        }
      }

      if (functionCallFound) {
        // Append the exact model parts to history
        contents.push({ role: 'model', parts: modelParts });

        const functionResponses = [];
        for (const call of functionCallsToExecute) {
           const toolResult = await executeTool(call, user);
           functionResponses.push({
             functionResponse: {
               name: call.name,
               response: { result: toolResult }
             }
           });
        }
        
        // Append function response as 'user' role
        contents.push({ role: 'user', parts: functionResponses });
        
        // Continue generation
        result = await model.generateContentStream({ contents });
      } else {
        break; // No more function calls, generation is done
      }
    }

    res.write('data: [DONE]\n\n');
    res.end();
  } catch (error: any) {
    console.error('AI Chat Error:', error);
    if (!res.headersSent) {
      return res.status(500).json({ error: 'Failed to communicate with AI', details: error.message });
    } else {
      res.write(`data: ${JSON.stringify({ error: error.message })}\n\n`);
      res.end();
    }
  }
};
