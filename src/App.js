import React, { useState, useEffect, useRef } from 'react';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Cell } from 'recharts';
import Calendar from 'react-calendar';
import 'react-calendar/dist/Calendar.css';
import { supabase } from './supabaseClient';
import { isHoliday, getHolidayName } from './holidays';
import './App.css';

const WEATHER_ICONS = {
  Clear: '☀️', Clouds: '☁️', Rain: '🌧️', Drizzle: '🌦️',
  Thunderstorm: '⛈️', Snow: '❄️', Mist: '🌫️', Fog: '🌫️', Haze: '🌫️',
};

function formatDate(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getWeekDates() {
  const today = new Date();
  const day = today.getDay();
  const monday = new Date(today);
  monday.setDate(today.getDate() - (day === 0 ? 6 : day - 1));
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(monday);
    d.setDate(monday.getDate() + i);
    return d;
  });
}

function WeeklyChart({ statsData, totalTodos, dateTodoCount }) {
  const weekLabels = ['월', '화', '수', '목', '금', '토', '일'];
  const today = formatDate(new Date());

  const data = getWeekDates().map((date, i) => {
    const dateStr = formatDate(date);
    const s = statsData[dateStr] || { completed: 0, hidden: 0 };
    const totalForDay = totalTodos + (dateTodoCount[dateStr] || 0);
    const visible = Math.max(totalForDay - s.hidden, 0);
    const rate = visible > 0 ? Math.min(Math.round(s.completed / visible * 100), 100) : 0;
    return { day: weekLabels[i], rate, isToday: dateStr === today };
  });

  return (
    <ResponsiveContainer width="100%" height={180}>
      <BarChart data={data} barSize={28}>
        <XAxis dataKey="day" tick={{ fontSize: 13 }} axisLine={false} tickLine={false} />
        <YAxis domain={[0, 100]} tick={{ fontSize: 12 }} axisLine={false} tickLine={false} unit="%" width={36} />
        <Tooltip formatter={(v) => [`${v}%`, '달성률']} cursor={{ fill: '#f3f4f6' }} />
        <Bar dataKey="rate" radius={[6, 6, 0, 0]}>
          {data.map((entry, index) => (
            <Cell key={index} fill={entry.isToday ? '#60a5fa' : '#bfdbfe'} />
          ))}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

function MonthlyHeatmap({ statsData, totalTodos, dateTodoCount }) {
  const today = new Date();
  const year = today.getFullYear();
  const month = today.getMonth();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const firstDay = new Date(year, month, 1).getDay();
  const offset = firstDay === 0 ? 6 : firstDay - 1;

  const cells = [
    ...Array(offset).fill(null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ];

  function getColorInfo(day) {
    if (!day) return { bg: 'transparent', dark: false };
    const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const s = statsData[dateStr] || { completed: 0, hidden: 0 };
    const totalForDay = totalTodos + (dateTodoCount[dateStr] || 0);
    const visible = Math.max(totalForDay - s.hidden, 0);
    if (visible === 0 || s.completed === 0) return { bg: '#f3f4f6', dark: false };
    const rate = Math.min(s.completed / visible, 1);
    if (rate >= 0.8) return { bg: '#1e40af', dark: true };
    if (rate >= 0.5) return { bg: '#3b82f6', dark: true };
    return { bg: '#bfdbfe', dark: false };
  }

  const todayDay = today.getMonth() === month ? today.getDate() : null;

  return (
    <div className="heatmap">
      {['월', '화', '수', '목', '금', '토', '일'].map(d => (
        <div key={d} className="heatmap-label">{d}</div>
      ))}
      {cells.map((day, i) => {
        const { bg, dark } = getColorInfo(day);
        return (
          <div
            key={i}
            className={`heatmap-cell${day === todayDay ? ' today' : ''}${dark ? ' dark' : ''}`}
            style={{ background: bg }}
            title={day ? `${month + 1}월 ${day}일` : ''}
          >
            {day && <span>{day}</span>}
          </div>
        );
      })}
    </div>
  );
}

function App() {
  const [todos, setTodos] = useState([]);
  const [dateStatus, setDateStatus] = useState([]);
  const [statsData, setStatsData] = useState({});
  const [totalTodos, setTotalTodos] = useState(0);
  const [completedDates, setCompletedDates] = useState([]);
  const [newTodo, setNewTodo] = useState('');
  const [selectedDate, setSelectedDate] = useState(new Date());
  const [weather, setWeather] = useState(null);
  const [todoMode, setTodoMode] = useState('all');
  const [dateTodoCount, setDateTodoCount] = useState({});
  const [dateRange, setDateRange] = useState([new Date(), new Date()]);
  const [todoCardMaxHeight, setTodoCardMaxHeight] = useState(null);
  const [expandedTodoId, setExpandedTodoId] = useState(null);
  const [memoValues, setMemoValues] = useState({});
  const [memoModalMode, setMemoModalMode] = useState('view');
  const leftCardRef = useRef(null);

  useEffect(() => {
    fetchTodos();
    fetchStats();
    fetchCompletedDates();
    fetchWeather();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!leftCardRef.current) return;
    const observer = new ResizeObserver(() => {
      if (leftCardRef.current) {
        setTodoCardMaxHeight(leftCardRef.current.offsetHeight);
      }
    });
    observer.observe(leftCardRef.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    fetchTodos();
    fetchDateStatus();
  }, [selectedDate]); // eslint-disable-line react-hooks/exhaustive-deps

  async function fetchWeather() {
    try {
      const res = await fetch(
        `https://api.openweathermap.org/data/2.5/weather?q=Seoul&appid=${process.env.REACT_APP_WEATHER_API_KEY}&units=metric&lang=kr`
      );
      const data = await res.json();
      const cityNameKr = { Seoul: '서울', Busan: '부산', Incheon: '인천', Daegu: '대구', Daejeon: '대전', Gwangju: '광주' };
      setWeather({
        temp: Math.round(data.main.temp),
        desc: data.weather[0].description,
        main: data.weather[0].main,
        humidity: data.main.humidity,
        city: cityNameKr[data.name] || data.name,
      });
    } catch (e) {
      console.error('날씨 불러오기 실패', e);
    }
  }

  async function fetchTodos() {
    const dateStr = formatDate(selectedDate);
    const { data } = await supabase
      .from('todos')
      .select('*')
      .or(`date.is.null,date.eq.${dateStr},and(date.lte.${dateStr},end_date.gte.${dateStr})`)
      .order('created_at');
    if (data) {
      setTodos(data);
      setTotalTodos(data.filter(t => t.date === null).length);
    }
  }

  async function fetchDateStatus() {
    const dateStr = formatDate(selectedDate);
    const { data } = await supabase.from('todo_date_status').select('*').eq('date', dateStr);
    if (data) setDateStatus(data);
  }

  async function fetchStats() {
    const today = new Date();
    const firstOfMonth = new Date(today.getFullYear(), today.getMonth(), 1);
    const startDate = formatDate(firstOfMonth);
    const endDate = formatDate(new Date(today.getFullYear(), today.getMonth() + 1, 0));

    const [{ data: statusData }, { data: globalData }, { data: dateData }] = await Promise.all([
      supabase.from('todo_date_status').select('date, completed, hidden').gte('date', startDate).lte('date', endDate),
      supabase.from('todos').select('id').is('date', null),
      supabase.from('todos').select('date').not('date', 'is', null).gte('date', startDate).lte('date', endDate),
    ]);

    const grouped = {};
    statusData?.forEach(s => {
      if (!grouped[s.date]) grouped[s.date] = { completed: 0, hidden: 0 };
      if (s.completed) grouped[s.date].completed++;
      if (s.hidden) grouped[s.date].hidden++;
    });

    const dateCount = {};
    dateData?.forEach(t => {
      dateCount[t.date] = (dateCount[t.date] || 0) + 1;
    });

    setStatsData(grouped);
    setTotalTodos(globalData?.length || 0);
    setDateTodoCount(dateCount);
  }

  async function fetchCompletedDates() {
    const { data } = await supabase.from('todo_date_status').select('date').eq('completed', true);
    if (data) setCompletedDates([...new Set(data.map(d => d.date))]);
  }

  async function addTodo() {
    if (!newTodo.trim()) return;
    let todoData = { task: newTodo.trim() };
    if (todoMode === 'date') {
      const start = formatDate(dateRange[0]);
      const end = formatDate(dateRange[1]);
      todoData.date = start;
      if (start !== end) todoData.end_date = end;
    }
    await supabase.from('todos').insert(todoData);
    setNewTodo('');
    fetchTodos();
    fetchStats();
  }

  async function toggleTodo(todoId, completed) {
    const dateStr = formatDate(selectedDate);
    await supabase.from('todo_date_status').upsert(
      { todo_id: todoId, date: dateStr, completed: !completed },
      { onConflict: 'todo_id,date' }
    );
    fetchDateStatus();
    fetchCompletedDates();
    fetchStats();
  }

  async function hideTodoForDate(todoId) {
    const dateStr = formatDate(selectedDate);
    await supabase.from('todo_date_status').upsert(
      { todo_id: todoId, date: dateStr, hidden: true },
      { onConflict: 'todo_id,date' }
    );
    fetchDateStatus();
    fetchStats();
  }

  function handleTodoClick(todo) {
    if (expandedTodoId === todo.id) {
      setExpandedTodoId(null);
    } else {
      setExpandedTodoId(todo.id);
      setMemoValues(prev => ({ ...prev, [todo.id]: todo.memo || '' }));
      setMemoModalMode(todo.memo ? 'view' : 'edit');
    }
  }

  function renderMemoWithLinks(text) {
    const parts = text.split(/(https?:\/\/[^\s]+)/g);
    return parts.map((part, i) => {
      if (/^https?:\/\//.test(part)) {
        return <a key={i} href={part} target="_blank" rel="noopener noreferrer" className="memo-link">{part}</a>;
      }
      return part ? <span key={i}>{part}</span> : null;
    });
  }

  async function saveMemo(todoId) {
    const memo = memoValues[todoId] || '';
    await supabase.from('todos').update({ memo }).eq('id', todoId);
    fetchTodos();
  }

  async function deleteTodoForever(todoId) {
    await supabase.from('todos').delete().eq('id', todoId);
    fetchTodos();
    fetchDateStatus();
    fetchCompletedDates();
    fetchStats();
  }

  const visibleTodos = todos
    .map(t => {
      const status = dateStatus.find(s => s.todo_id === t.id);
      return { ...t, completed: status?.completed || false, hidden: status?.hidden || false };
    })
    .filter(t => !t.hidden);

  function tileContent({ date, view }) {
    if (view !== 'month') return null;
    const dateStr = formatDate(date);
    const holiday = getHolidayName(dateStr);
    const hasCompleted = completedDates.includes(dateStr);
    return (
      <div className="tile-content">
        {holiday && <div className="cal-holiday">{holiday}</div>}
        <div className="cal-dots">
          {hasCompleted && <div className="cal-dot" />}
        </div>
      </div>
    );
  }

  function tileClassName({ date, view }) {
    if (view !== 'month') return null;
    const dateStr = formatDate(date);
    return isHoliday(dateStr) ? 'holiday' : null;
  }

  return (
    <div className="app">
      <header className="header">
        <div>
          <h1>My Schedule</h1>
          <p>Plan your day</p>
        </div>
        {weather && (
          <div className="weather">
            <span className="weather-icon">{WEATHER_ICONS[weather.main] || '🌡️'}</span>
            <div className="weather-info">
              <span className="weather-city">{weather.city}</span>
              <span className="weather-temp">{weather.temp}°C</span>
              <span className="weather-desc">{weather.desc} · 습도 {weather.humidity}%</span>
            </div>
          </div>
        )}
      </header>

      <div className="content">
        {/* 통계 카드 */}
        <div className="card" ref={leftCardRef}>
          <h2>이번 주 달성률</h2>
          <WeeklyChart statsData={statsData} totalTodos={totalTodos} dateTodoCount={dateTodoCount} />

          <h2 style={{ marginTop: '24px' }}>이번 달 달성 현황</h2>
          <div className="heatmap-legend">
            <span>적음</span>
            <span className="legend-box" style={{ background: '#f3f4f6' }} />
            <span className="legend-box" style={{ background: '#bfdbfe' }} />
            <span className="legend-box" style={{ background: '#3b82f6' }} />
            <span className="legend-box" style={{ background: '#1e40af' }} />
            <span>많음</span>
          </div>
          <MonthlyHeatmap statsData={statsData} totalTodos={totalTodos} dateTodoCount={dateTodoCount} />
        </div>

        {/* To-do List */}
        <div className="card" style={todoCardMaxHeight ? { height: `${todoCardMaxHeight}px` } : {}}>
          <h2>To-do List</h2>

          <Calendar
            onChange={todoMode === 'all' ? setSelectedDate : setDateRange}
            value={todoMode === 'all' ? selectedDate : dateRange}
            selectRange={todoMode === 'date'}
            tileContent={tileContent}
            tileClassName={tileClassName}
            locale="ko-KR"
          />
          {todoMode === 'date' && Array.isArray(dateRange) && dateRange[0] && dateRange[1] && (
            <div className="range-label">
              📅 {formatDate(dateRange[0])} ~ {formatDate(dateRange[1])}
            </div>
          )}

          <div className="input-row" style={{ marginTop: '12px' }}>
            <div className="todo-mode-toggle">
              <button
                className={todoMode === 'all' ? 'active' : ''}
                onClick={() => setTodoMode('all')}
                title="모든 날짜에 추가"
              >전체</button>
              <button
                className={todoMode === 'date' ? 'active' : ''}
                onClick={() => setTodoMode('date')}
                title="이 날짜에만 추가"
              >날짜</button>
            </div>
            <input
              placeholder={todoMode === 'all' ? '모든 날짜에 표시될 할 일' : '이 날짜에만 표시될 할 일'}
              value={newTodo}
              onChange={e => setNewTodo(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && addTodo()}
            />
            <button onClick={addTodo}>추가</button>
          </div>

          {visibleTodos.length === 0 && (
            <div className="empty">할 일을 추가해보세요!</div>
          )}

          <ul className="todo-list">
            {visibleTodos.map(t => (
              <li key={t.id} className={t.completed ? 'done' : ''}>
                <div className="todo-item-row">
                  <input type="checkbox" checked={t.completed} onChange={() => toggleTodo(t.id, t.completed)} />
                  <span className="task-text" onClick={() => handleTodoClick(t)}>
                    {t.task}
                    {t.memo && <span className="memo-dot" title="메모 있음" />}
                  </span>
                  {t.date === null && <span className="todo-badge">전체</span>}
                  {t.date !== null && t.end_date && <span className="todo-badge">{t.date.slice(5)} ~ {t.end_date.slice(5)}</span>}
                  {t.date !== null && !t.end_date && <span className="todo-badge">{t.date.slice(5)}</span>}
                  <button className="del-btn" title="이 날짜에서만 숨기기" onClick={() => hideTodoForDate(t.id)}>×</button>
                  <button className="del-btn forever" title="모든 날짜에서 삭제" onClick={() => deleteTodoForever(t.id)}>🗑</button>
                </div>
              </li>
            ))}
          </ul>

          {visibleTodos.length > 0 && (
            <div className="total">완료 {visibleTodos.filter(t => t.completed).length} / {visibleTodos.length}</div>
          )}
        </div>
      </div>
      {expandedTodoId !== null && (() => {
        const todo = visibleTodos.find(t => t.id === expandedTodoId);
        if (!todo) return null;
        return (
          <div className="memo-overlay" onClick={() => setExpandedTodoId(null)}>
            <div className="memo-modal" onClick={e => e.stopPropagation()}>
              <div className="memo-modal-title">{todo.task}</div>
              {memoModalMode === 'view' ? (
                <>
                  <div className="memo-view">
                    {memoValues[expandedTodoId]
                      ? renderMemoWithLinks(memoValues[expandedTodoId])
                      : <span className="memo-empty">메모가 없습니다</span>}
                  </div>
                  <div className="memo-modal-btns">
                    <button className="memo-cancel-btn" onClick={() => setExpandedTodoId(null)}>닫기</button>
                    <button className="memo-save-btn" onClick={() => setMemoModalMode('edit')}>편집</button>
                  </div>
                </>
              ) : (
                <>
                  <textarea
                    className="memo-modal-textarea"
                    placeholder="메모를 입력하세요"
                    value={memoValues[expandedTodoId] || ''}
                    onChange={e => setMemoValues(prev => ({ ...prev, [expandedTodoId]: e.target.value }))}
                    rows={5}
                    autoFocus
                  />
                  <div className="memo-modal-btns">
                    <button className="memo-cancel-btn" onClick={() => setExpandedTodoId(null)}>취소</button>
                    <button className="memo-save-btn" onClick={() => { saveMemo(expandedTodoId); setExpandedTodoId(null); }}>저장</button>
                  </div>
                </>
              )}
            </div>
          </div>
        );
      })()}
    </div>
  );
}

export default App;
