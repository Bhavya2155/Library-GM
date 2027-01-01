import { useState, useEffect, useMemo } from 'react';
import useSWR from 'swr';
import { createPortal } from 'react-dom';
import axios from 'axios';
import { Plus, Search, Trash2, Pencil, X } from 'lucide-react';
import Dropdown from '../components/Dropdown';
import toast from 'react-hot-toast';

interface IsbnPrefixInfo {
  prefix: string;
  maxNumber: number;
  nextNumber: number;
  count: number;
  vacantCount?: number;
  vacantNumbers?: number[];
}

export default function Books() {
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 80);
    return () => clearTimeout(timer);
  }, [search]);
  const [sortConfig, setSortConfig] = useState('');
  const [filterCategory, setFilterCategory] = useState('All');
  const [filterLanguage, setFilterLanguage] = useState('All');
  const [activePrefixTab, setActivePrefixTab] = useState('All');
  const [visibleCount, setVisibleCount] = useState(60);
  const [isFilterMenuOpen, setIsFilterMenuOpen] = useState(false);

  // Single shared SWR cache key with Circulation — instant 0ms search, filter, sort & tabs
  const { data: books = [], mutate, isLoading } = useSWR<any[]>('/books', { keepPreviousData: true });
  const mutatePrefixes = () => {};
  const [showModal, setShowModal] = useState(false);
  const sortOptions = [
    { value: '', label: 'Default (ISBN Asc)' },
    { value: 'isbn-asc', label: 'ISBN / ID (Asc)' },
    { value: 'isbn-desc', label: 'ISBN / ID (Desc)' },
    { value: 'title-asc', label: 'Title (A-Z)' },
    { value: 'title-desc', label: 'Title (Z-A)' },
    { value: 'author-asc', label: 'Author (A-Z)' },
    { value: 'author-desc', label: 'Author (Z-A)' },
    { value: 'category-asc', label: 'Category (A-Z)' },
    { value: 'category-desc', label: 'Category (Z-A)' },
    { value: 'language-asc', label: 'Language (A-Z)' },
    { value: 'language-desc', label: 'Language (Z-A)' },
  ];
  const categoryOptions = [
    { value: 'All', label: 'All' },
    { value: 'Fiction', label: 'Fiction' },
    { value: 'Non-Fiction', label: 'Non-Fiction' },
    { value: 'Literature', label: 'Literature' },
    { value: 'Science', label: 'Science' },
    { value: 'History', label: 'History' },
    { value: 'Biography', label: 'Biography' },
    { value: 'Children', label: 'Children' },
    { value: 'Spiritual', label: 'Spiritual' },
    { value: 'Mythology', label: 'Mythology' },
    { value: 'Self-Help', label: 'Self-Help' },
    { value: 'Motivation', label: 'Motivation' },
    { value: 'Management', label: 'Management' },
    { value: 'Business', label: 'Business' },
  ];
  const languageOptions = [
    { value: 'All', label: 'All' },
    { value: 'English', label: 'English' },
    { value: 'Hindi', label: 'Hindi' },
    { value: 'Gujarati', label: 'Gujarati' },
    { value: 'Sanskrit', label: 'Sanskrit' },
  ];
  const [form, setForm] = useState({ title: '', author: '', isbn: '', category: '', language: 'English', quantity: 1 });
  const [editingId, setEditingId] = useState<string | null>(null);
  const [isbnPrefix, setIsbnPrefix] = useState('');
  const [isbnNumber, setIsbnNumber] = useState('');
  const [originalIsbn, setOriginalIsbn] = useState('');
  const [showAllVacant, setShowAllVacant] = useState(false);

  const getIsbnPrefix = (isbn: string): string => {
    const trimmed = String(isbn || '').trim();
    const match = trimmed.match(/^([A-Za-z]+)-(\d+)$/);
    return match ? `${match[1].toUpperCase()}-` : 'Other';
  };

  const compareIsbnNatural = (a: string, b: string): number => {
    const matchA = String(a || '').trim().match(/^([A-Za-z]+)-(\d+)$/);
    const matchB = String(b || '').trim().match(/^([A-Za-z]+)-(\d+)$/);
    if (matchA && matchB) {
      const prefixCmp = matchA[1].toUpperCase().localeCompare(matchB[1].toUpperCase());
      if (prefixCmp !== 0) return prefixCmp;
      return parseInt(matchA[2], 10) - parseInt(matchB[2], 10);
    }
    if (matchA) return -1;
    if (matchB) return 1;
    return String(a || '').localeCompare(String(b || ''), undefined, { numeric: true, sensitivity: 'base' });
  };

  // Reset chunk size whenever filters/search/tab change for instant rendering
  useEffect(() => {
    setVisibleCount(60);
  }, [debouncedSearch, filterCategory, filterLanguage, activePrefixTab, sortConfig]);

  // Compute all ISBN prefixes, next numbers, and vacant gap numbers locally (0ms, zero extra API calls)
  const isbnPrefixes = useMemo<IsbnPrefixInfo[]>(() => {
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
    return Array.from(prefixMap.entries())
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
  }, [books]);

  // Apply search, category, and language filters locally in memory (instant 0ms response)
  const filteredBooks = useMemo(() => {
    const searchTerms = debouncedSearch
      ? debouncedSearch.replace(/[.,]/g, ' ').trim().toLowerCase().split(/\s+/).filter(Boolean)
      : [];
    const catFilter = filterCategory !== 'All' ? filterCategory.toLowerCase() : '';
    const langFilter = filterLanguage !== 'All' ? filterLanguage.toLowerCase() : '';

    if (searchTerms.length === 0 && !catFilter && !langFilter) return books;

    return books.filter((b: any) => {
      if (catFilter && !String(b.category || '').toLowerCase().includes(catFilter)) return false;
      if (langFilter && !String(b.language || '').toLowerCase().includes(langFilter)) return false;
      if (searchTerms.length > 0) {
        const haystack = `${b.title || ''} ${b.author || ''} ${b.isbn || ''}`.toLowerCase();
        for (const term of searchTerms) {
          if (!haystack.includes(term)) return false;
        }
      }
      return true;
    });
  }, [books, debouncedSearch, filterCategory, filterLanguage]);

  const prefixTabs = useMemo(() => {
    const counts = new Map<string, number>();
    let otherCount = 0;

    for (const p of isbnPrefixes) {
      counts.set(p.prefix, 0);
    }

    for (const book of filteredBooks) {
      const prefix = getIsbnPrefix(book.isbn);
      if (prefix === 'Other') {
        otherCount += 1;
      } else {
        counts.set(prefix, (counts.get(prefix) || 0) + 1);
      }
    }

    const sortedPrefixes = Array.from(counts.keys()).sort((a, b) => a.localeCompare(b));
    const tabs = [
      { key: 'All', label: 'All', count: filteredBooks.length },
      ...sortedPrefixes.map((prefix) => ({ key: prefix, label: prefix, count: counts.get(prefix) || 0 })),
    ];

    if (otherCount > 0 || activePrefixTab === 'Other') {
      tabs.push({ key: 'Other', label: 'Other', count: otherCount });
    }

    return tabs;
  }, [filteredBooks, isbnPrefixes, activePrefixTab]);

  const displayedBooks = useMemo(() => {
    const tabBooks = activePrefixTab === 'All'
      ? filteredBooks
      : filteredBooks.filter((book) => getIsbnPrefix(book.isbn) === activePrefixTab);

    if (!sortConfig || sortConfig === 'isbn-asc') {
      return [...tabBooks].sort((a, b) => compareIsbnNatural(a.isbn, b.isbn));
    }
    if (sortConfig === 'isbn-desc') {
      return [...tabBooks].sort((a, b) => compareIsbnNatural(b.isbn, a.isbn));
    }
    const [field, order] = sortConfig.split('-');
    const dir = order === 'desc' ? -1 : 1;
    return [...tabBooks].sort((a, b) =>
      String(a[field] || '').localeCompare(String(b[field] || ''), undefined, { sensitivity: 'base' }) * dir
    );
  }, [filteredBooks, activePrefixTab, sortConfig]);

  const visibleBooks = useMemo(() => displayedBooks.slice(0, visibleCount), [displayedBooks, visibleCount]);
  const remainingCount = Math.max(0, displayedBooks.length - visibleBooks.length);

  const selectedPrefixInfo = isbnPrefixes.find((p) => p.prefix === isbnPrefix);

  const handlePrefixChange = (nextPrefix: string) => {
    setIsbnPrefix(nextPrefix);
    setShowAllVacant(false);
    if (!nextPrefix) {
      setIsbnNumber('');
      return;
    }
    if (nextPrefix === 'CUSTOM') {
      setIsbnNumber(editingId ? originalIsbn : '');
      return;
    }
    if (editingId && originalIsbn) {
      const origMatch = originalIsbn.match(/^([A-Za-z]+)-(\d+)$/);
      if (origMatch && `${origMatch[1].toUpperCase()}-` === nextPrefix) {
        setIsbnNumber(origMatch[2]);
        return;
      }
    }
    const info = isbnPrefixes.find((p) => p.prefix === nextPrefix);
    setIsbnNumber(info ? String(info.nextNumber) : '');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanNum = isbnNumber.trim();
    if (!isbnPrefix || !cleanNum) {
      toast.error('Please select an ISBN prefix and enter a number');
      return;
    }
    const finalIsbn = isbnPrefix === 'CUSTOM' ? cleanNum : `${isbnPrefix}${cleanNum}`;
    const currentForm = { ...form, isbn: finalIsbn };
    const isEdit = !!editingId;
    const editId = editingId;
    setShowModal(false);
    setForm({ title: '', author: '', isbn: '', category: '', language: 'English', quantity: 1 });
    setEditingId(null);
    setIsbnPrefix('');
    setIsbnNumber('');
    setOriginalIsbn('');

    try {
      if (isEdit) {
        mutate(
          books.map((b: any) => b._id === editId ? { ...b, ...currentForm } : b),
          false
        );
        await axios.put(`/books/${editId}`, currentForm);
        toast.success('Book updated');
      } else {
        const res = await axios.post('/books', currentForm);
        mutate([res.data, ...books], false);
        toast.success('Book added');
      }
      mutate();
      mutatePrefixes();
    } catch (err: any) {
      mutate();
      toast.error(err.response?.data?.error || 'Error saving book');
    }
  };

  const handleEdit = (book: any) => {
    const rawIsbn = String(book.isbn || '').trim();
    setOriginalIsbn(rawIsbn);
    const match = rawIsbn.match(/^([A-Za-z]+)-(\d+)$/);
    if (match) {
      setIsbnPrefix(`${match[1].toUpperCase()}-`);
      setIsbnNumber(match[2]);
    } else {
      setIsbnPrefix('CUSTOM');
      setIsbnNumber(rawIsbn);
    }
    setForm({
      title: book.title,
      author: book.author,
      isbn: rawIsbn,
      category: book.category,
      language: book.language || 'English',
      quantity: book.quantity
    });
    setEditingId(book._id);
    setShowModal(true);
  };

  const handleDelete = async (id: string) => {
    if (!window.confirm('Remove this book from the Books Catalog? (If it has circulation records, it will still be kept in the Circulation desk.)')) return;
    mutate(books.filter((b: any) => b._id !== id), false);
    try {
      const res = await axios.delete(`/books/${id}`);
      toast.success(res.data?.message || 'Book deleted');
      mutate();
      mutatePrefixes();
    } catch (err: any) {
      mutate();
      toast.error(err.response?.data?.error || 'Error deleting book');
    }
  };

  return (
    <div className="h-full overflow-y-auto p-4 md:p-8 relative">
      <div className="max-w-7xl mx-auto space-y-6 md:space-y-8 relative z-10">

        <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 mb-8 shrink-0 relative z-20 w-full">
          <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 drop-shadow-sm whitespace-nowrap">Books Catalog</h1>
          
          <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3 xl:gap-4 w-full md:w-auto">
            
            {/* Search Box - always visible but adapts width */}
              <div className="relative w-full sm:w-auto">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={20} />
                <input
                  type="text"
                  placeholder="Search books..."
                  className="pl-10 pr-10 py-2 bg-white/60 backdrop-blur-md border border-white/50 rounded-xl focus:ring-2 focus:ring-indigo-500/50 outline-none w-full sm:w-72 shadow-sm hover:bg-white/80 transition-colors text-slate-700 placeholder:text-slate-400"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
                {search && (
                  <button onClick={() => setSearch('')} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 transition-colors">
                    <X size={16} />
                  </button>
                )}
              </div>

            <div className="flex items-center gap-2 xl:gap-4">
              {/* Backdrop for closing mobile menu when clicking outside */}
              {isFilterMenuOpen && (
                <div 
                  className="fixed inset-0 z-20"
                  onClick={() => setIsFilterMenuOpen(false)}
                ></div>
              )}

              {/* Action Filters (Hidden on Mobile, Dropdown on Mobile) */}
              <div className={`flex-col items-end sm:items-start gap-3 absolute top-full right-0 mt-2 p-4 bg-white/95 backdrop-blur-xl rounded-2xl shadow-2xl border border-slate-200 z-30 transition-all ${isFilterMenuOpen ? 'flex' : 'hidden'}`}>
                <div className="flex justify-between sm:justify-start items-center gap-2 bg-white/50 backdrop-blur-md px-4 py-2 xl:px-3 xl:py-1.5 rounded-xl border border-white/60 shadow-sm w-full xl:w-auto relative z-40">
                  <span className="text-slate-500 font-medium whitespace-nowrap">Sort:</span>
                  <div className="flex items-center gap-1 w-full justify-end">
                    <Dropdown options={sortOptions} value={sortConfig} onChange={setSortConfig} align="center" />
                  </div>
                </div>
                
                <div className="flex justify-between sm:justify-start items-center gap-2 bg-white/50 backdrop-blur-md px-4 py-2 xl:px-3 xl:py-1.5 rounded-xl border border-white/60 shadow-sm w-full xl:w-auto relative z-20">
                  <span className="text-slate-500 font-medium">Category:</span>
                  <Dropdown options={categoryOptions} value={filterCategory} onChange={setFilterCategory} align="center" />
                </div>

                <div className="flex justify-between sm:justify-start items-center gap-2 bg-white/50 backdrop-blur-md px-4 py-2 xl:px-3 xl:py-1.5 rounded-xl border border-white/60 shadow-sm w-full xl:w-auto relative z-10">
                  <span className="text-slate-500 font-medium">Language:</span>
                  <Dropdown options={languageOptions} value={filterLanguage} onChange={setFilterLanguage} align="right" />
                </div>
              </div>

              <button 
                onClick={() => setIsFilterMenuOpen(!isFilterMenuOpen)}
                className="px-4 py-2 bg-white/60 backdrop-blur-md border border-white/50 rounded-xl text-slate-700 font-medium hover:bg-white/80 shadow-sm transition-colors relative z-20 shrink-0 flex items-center gap-2"
              >
                <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"></polygon></svg>
                <span className="hidden sm:inline">Filters</span>
              </button>

              {/* Always Visible Actions */}
              <button
                onClick={() => {
                  setEditingId(null);
                  setOriginalIsbn('');
                  setShowAllVacant(false);
                  if (activePrefixTab === 'Other') {
                    setIsbnPrefix('CUSTOM');
                    setIsbnNumber('');
                  } else if (activePrefixTab !== 'All') {
                    setIsbnPrefix(activePrefixTab);
                    const info = isbnPrefixes.find((p) => p.prefix === activePrefixTab);
                    setIsbnNumber(info ? String(info.nextNumber) : '');
                  } else {
                    setIsbnPrefix('');
                    setIsbnNumber('');
                  }
                  setForm({ title: '', author: '', isbn: '', category: '', language: 'English', quantity: 1 });
                  setShowModal(true);
                }}
                className="bg-gradient-to-r from-indigo-500 to-indigo-600 hover:from-indigo-600 hover:to-indigo-700 text-white px-4 sm:px-5 py-2 rounded-xl font-medium flex items-center justify-center gap-2 shadow-md shadow-indigo-200 transition-all hover:-translate-y-0.5 shrink-0"
              >
                <Plus size={20} /> <span>Add Book</span>
              </button>
            </div>
          </div>
        </div>

        <div className="bg-white/60 backdrop-blur-xl rounded-2xl p-2 border border-white/50 shadow-sm overflow-x-auto custom-scrollbar">
          <div className="flex items-center gap-1.5 min-w-max">
            {prefixTabs.map((tab) => {
              const isActive = activePrefixTab === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setActivePrefixTab(tab.key)}
                  className={`px-3.5 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-all duration-200 flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                    isActive
                      ? 'bg-gradient-to-r from-indigo-500 to-indigo-600 text-white shadow-md shadow-indigo-200'
                      : 'text-slate-600 hover:bg-white/80 hover:text-indigo-600'
                  }`}
                >
                  <span className={tab.key !== 'All' && tab.key !== 'Other' ? 'font-mono' : ''}>
                    {tab.label}
                  </span>
                  <span
                    className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold leading-none ${
                      isActive ? 'bg-white/20 text-white' : 'bg-slate-200/70 text-slate-600'
                    }`}
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="bg-white/80 backdrop-blur-md rounded-2xl shadow-xl border border-white/60 overflow-hidden">
          <div className="overflow-x-auto pb-2">
            <table className="w-full text-left border-collapse table-auto min-w-[900px]">
              <thead>
                <tr className="bg-white/40 text-slate-600 text-xs uppercase tracking-wider border-b border-white/50 backdrop-blur-md">
                  <th className="px-3 py-3 md:p-4 font-semibold whitespace-nowrap w-[10%]">ISBN / ID</th>
                  <th className="px-3 py-3 md:p-4 font-semibold whitespace-nowrap w-[25%] min-w-[200px]">Title</th>
                  <th className="px-3 py-3 md:p-4 font-semibold whitespace-nowrap w-[15%] min-w-[150px]">Author</th>
                  <th className="px-3 py-3 md:p-4 font-semibold whitespace-nowrap w-[15%] min-w-[180px]">Category</th>
                  <th className="px-3 py-3 md:p-4 font-semibold whitespace-nowrap w-[10%] min-w-[100px]">Language</th>
                  <th className="px-3 py-3 md:p-4 font-semibold whitespace-nowrap w-[10%] min-w-[120px]">Availability</th>
                  <th className="px-3 py-3 md:p-4 font-semibold whitespace-nowrap w-[10%] text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/40 text-sm">
                {visibleBooks.map((book: any) => (
                  <tr key={book._id} className="hover:bg-white/60 transition-colors duration-200">
                    <td className="px-3 py-3 md:p-4 text-slate-500 font-mono text-xs truncate max-w-[80px] md:max-w-[120px]">{book.isbn}</td>
                    <td className="px-3 py-3 md:p-4 text-slate-900 font-medium truncate max-w-[150px] md:max-w-[250px]" title={book.title}>{book.title}</td>
                    <td className="px-3 py-3 md:p-4 text-slate-600 truncate max-w-[120px] md:max-w-[180px]" title={book.author}>{book.author}</td>
                    <td className="px-3 py-3 md:p-4">
                      <span className="inline-block bg-indigo-50/80 text-indigo-700 px-3 py-1 rounded-full text-[11px] font-bold border border-indigo-100/50 shadow-sm truncate max-w-[120px] md:max-w-[160px]" title={book.category}>
                        {book.category}
                      </span>
                    </td>
                    <td className="px-3 py-3 md:p-4 text-slate-600 text-sm">
                      {book.language || 'English'}
                    </td>
                    <td className="px-3 py-3 md:p-4 whitespace-nowrap">
                      <span className={`px-2.5 py-1 rounded-full text-xs font-semibold ${book.availableCopies > 0 ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-700'}`}>
                        {Math.max(0, book.availableCopies)} / {book.quantity}
                      </span>
                    </td>
                    <td className="px-3 py-3 md:p-4 flex gap-2 justify-end">
                      <button onClick={() => handleEdit(book)} className="text-indigo-500 hover:text-indigo-700 transition-colors p-1" title="Edit Book">
                        <Pencil size={18} />
                      </button>
                      <button onClick={() => handleDelete(book._id)} className="text-red-500 hover:text-red-700 transition-colors p-1" title="Delete Book">
                        <Trash2 size={18} />
                      </button>
                    </td>
                  </tr>
                ))}
                {isLoading && displayedBooks.length === 0 && (
                  <tr>
                    <td colSpan={7} className="p-8 text-center text-slate-500">
                      <div className="flex flex-col items-center justify-center space-y-3">
                        <div className="w-6 h-6 border-2 border-indigo-200 border-t-indigo-600 rounded-full animate-spin"></div>
                        <p>Loading books...</p>
                      </div>
                    </td>
                  </tr>
                )}
                {!isLoading && displayedBooks.length === 0 && (
                  <tr>
                    <td colSpan={7} className="p-8 text-center text-slate-500 font-medium">No books found.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {remainingCount > 0 && (
            <div className="px-4 py-3 border-t border-slate-100 bg-white/60 flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm text-slate-600">
              <span>
                Showing <strong className="text-slate-900">{visibleBooks.length}</strong> of <strong className="text-slate-900">{displayedBooks.length}</strong> books
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setVisibleCount((prev) => prev + 60)}
                  className="px-3.5 py-1.5 rounded-lg bg-indigo-600 text-white font-medium hover:bg-indigo-700 transition-colors cursor-pointer"
                >
                  Load {Math.min(60, remainingCount)} more
                </button>
                <button
                  type="button"
                  onClick={() => setVisibleCount(displayedBooks.length)}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 font-medium hover:bg-slate-50 transition-colors cursor-pointer"
                >
                  Show all
                </button>
              </div>
            </div>
          )}
        </div>

        {showModal && createPortal(
          <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center z-[9999] p-4" onClick={() => setShowModal(false)}>
            <div className="bg-white rounded-2xl shadow-xl w-full max-w-md max-h-[90vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
              <div className="px-6 py-4 border-b border-slate-100 flex justify-between items-center">
                <h3 className="text-lg font-bold text-slate-900">{editingId ? 'Edit Book' : 'Add New Book'}</h3>
                <button type="button" onClick={() => setShowModal(false)} className="text-slate-400 hover:text-slate-700 transition-colors bg-slate-100 hover:bg-slate-200 p-1.5 rounded-full"><X size={20} /></button>
              </div>
              <form onSubmit={handleSubmit} className="p-6 flex flex-col gap-4">
                <input required placeholder="Title" className="w-full px-4 py-2 border rounded-lg focus:ring-2 focus:ring-indigo-100 focus:border-indigo-500" value={form.title} onChange={e => setForm({...form, title: e.target.value})} />
                <input required placeholder="Author" className="w-full px-4 py-2 border rounded-lg focus:ring-2 focus:ring-indigo-100 focus:border-indigo-500" value={form.author} onChange={e => setForm({...form, author: e.target.value})} />
                <div className="space-y-1">
                  <div className="flex gap-2">
                    <select
                      required
                      aria-label="ISBN Prefix"
                      className="w-28 shrink-0 px-3 py-2 border rounded-lg bg-white text-slate-700 font-mono text-sm focus:ring-2 focus:ring-indigo-100 focus:border-indigo-500 outline-none"
                      value={isbnPrefix}
                      onChange={e => handlePrefixChange(e.target.value)}
                    >
                      <option value="">Prefix</option>
                      {isbnPrefixes.map((p) => (
                        <option key={p.prefix} value={p.prefix}>{p.prefix}</option>
                      ))}
                      {isbnPrefix && isbnPrefix !== 'CUSTOM' && !isbnPrefixes.some((p) => p.prefix === isbnPrefix) && (
                        <option value={isbnPrefix}>{isbnPrefix}</option>
                      )}
                      <option value="CUSTOM">Custom</option>
                    </select>
                    <input
                      required
                      type={isbnPrefix && isbnPrefix !== 'CUSTOM' ? 'number' : 'text'}
                      min={isbnPrefix && isbnPrefix !== 'CUSTOM' ? 1 : undefined}
                      placeholder={isbnPrefix === 'CUSTOM' ? 'Full ISBN (e.g. 106)' : isbnPrefix ? 'Number' : 'Select prefix first'}
                      className="flex-1 min-w-0 px-4 py-2 border rounded-lg font-mono text-sm focus:ring-2 focus:ring-indigo-100 focus:border-indigo-500 outline-none"
                      value={isbnNumber}
                      onChange={e => setIsbnNumber(e.target.value)}
                    />
                  </div>
                  {isbnPrefix && isbnPrefix !== 'CUSTOM' && (
                    <div className="space-y-2 pt-1">
                      <div className="flex flex-wrap justify-between items-center gap-2 text-[11px] px-1 text-slate-500">
                        <span>
                          ISBN: <strong className="text-indigo-600 font-mono">{isbnNumber ? `${isbnPrefix}${isbnNumber}` : `${isbnPrefix}?`}</strong>
                        </span>
                        {selectedPrefixInfo && (
                          <button
                            type="button"
                            onClick={() => setIsbnNumber(String(selectedPrefixInfo.nextNumber))}
                            className={`px-2 py-0.5 rounded-md font-mono font-semibold border transition-colors cursor-pointer ${
                              isbnNumber === String(selectedPrefixInfo.nextNumber)
                                ? 'bg-indigo-600 text-white border-indigo-600'
                                : 'bg-indigo-50 text-indigo-700 border-indigo-200 hover:bg-indigo-100'
                            }`}
                          >
                            After last: {selectedPrefixInfo.nextNumber}
                          </button>
                        )}
                      </div>
                      {selectedPrefixInfo && (() => {
                        const vacant = selectedPrefixInfo.vacantNumbers || [];
                        const totalVacant = selectedPrefixInfo.vacantCount ?? vacant.length;
                        if (vacant.length === 0) {
                          return (
                            <p className="text-[11px] text-emerald-700 bg-emerald-50 border border-emerald-100 rounded-lg px-2.5 py-1.5">
                              No vacant numbers — 1 to {selectedPrefixInfo.maxNumber} are all filled.
                            </p>
                          );
                        }
                        const visibleVacant = showAllVacant ? vacant : vacant.slice(0, 12);
                        return (
                          <div className="bg-amber-50/70 border border-amber-200/80 rounded-lg p-2 space-y-1.5">
                            <div className="flex justify-between items-center text-[11px]">
                              <span className="font-semibold text-amber-800">
                                Vacant numbers ({totalVacant})
                              </span>
                              {vacant.length > 12 && (
                                <button
                                  type="button"
                                  onClick={() => setShowAllVacant((prev) => !prev)}
                                  className="text-indigo-600 hover:text-indigo-800 font-medium cursor-pointer"
                                >
                                  {showAllVacant ? 'Show less' : `Show all (${vacant.length})`}
                                </button>
                              )}
                            </div>
                            <div className={`flex flex-wrap gap-1 ${showAllVacant ? 'max-h-24 overflow-y-auto pr-1 custom-scrollbar' : ''}`}>
                              {visibleVacant.map((num) => {
                                const isSelected = isbnNumber === String(num);
                                return (
                                  <button
                                    key={num}
                                    type="button"
                                    onClick={() => setIsbnNumber(String(num))}
                                    className={`px-2 py-0.5 rounded font-mono text-[11px] font-semibold border transition-colors cursor-pointer ${
                                      isSelected
                                        ? 'bg-amber-500 text-white border-amber-500'
                                        : 'bg-white text-amber-800 border-amber-200 hover:bg-amber-100'
                                    }`}
                                    title={`Use ${isbnPrefix}${num}`}
                                  >
                                    {num}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })()}
                    </div>
                  )}
                </div>
                <input required placeholder="Category" className="w-full px-4 py-2 border rounded-lg focus:ring-2 focus:ring-indigo-100 focus:border-indigo-500" value={form.category} onChange={e => setForm({...form, category: e.target.value})} />
                <input required placeholder="Language (e.g. English, Hindi)" className="w-full px-4 py-2 border rounded-lg focus:ring-2 focus:ring-indigo-100 focus:border-indigo-500" value={form.language} onChange={e => setForm({...form, language: e.target.value})} />
                <input required type="number" min="1" placeholder="Quantity" className="w-full px-4 py-2 border rounded-lg focus:ring-2 focus:ring-indigo-100 focus:border-indigo-500" value={form.quantity} onChange={e => setForm({...form, quantity: parseInt(e.target.value)})} />
                <div className="mt-4 flex gap-3">
                  <button type="button" onClick={() => setShowModal(false)} className="flex-1 py-2 border rounded-lg hover:bg-slate-50 transition-colors font-medium">Cancel</button>
                  <button type="submit" className="flex-1 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 transition-colors font-medium">
                    {editingId ? 'Save Changes' : 'Save Book'}
                  </button>
                </div>
              </form>
            </div>
          </div>, document.body
        )}
      </div>
    </div>
  );
}
